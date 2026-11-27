import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { prisma } from './prisma';
import {
  MAX_ROUTE_IMAGE_BYTES,
  UPLOADS_PREFIX,
  ensureUploadDirs,
  uploadsRoot,
} from './lib/routeImages';
import { setupAdminAuth } from './plugins/adminAuth';
import { setupTelegramAuth } from './plugins/telegramAuth';
import { adminEventsRoutes } from './routes/admin/events';
import { adminParticipantsRoutes } from './routes/admin/participants';
import { adminResultsRoutes } from './routes/admin/results';
import { adminOpeningBroadcastRoutes } from './routes/admin/openingBroadcast';
import { adminRaceAnnouncementsRoutes } from './routes/admin/raceAnnouncements';
import { adminBroadcastsRoutes } from './routes/admin/broadcasts';
import { adminSettingsRoutes } from './routes/admin/settings';
import { adminAdminsRoutes } from './routes/admin/admins';
import { adminPickupRoutes } from './routes/admin/pickup';
import { setupAdminJournal } from './plugins/adminJournal';
import { adminFinanceRoutes } from './routes/admin/finance';
import { startSettings } from './lib/settings';
import { scheduleIndexNow } from './lib/indexnow';
import { processQueue as processBroadcasts } from './lib/broadcasts';
import { adminPromosRoutes } from './routes/admin/promos';
import { promoRoutes } from './routes/promo';
import { ratingRoutes } from './routes/rating';
import { seasonSummaryRoutes } from './routes/seasonSummary';
import { processSummaryMessages } from './lib/seasonSummary';
import { adminSessionRoutes } from './routes/admin/session';
import { authRoutes } from './routes/auth';
import { eventsRoutes } from './routes/events';
import { paymentsRoutes } from './routes/payments';
import { openingSubscriptionRoutes } from './routes/openingSubscription';
import { telegramWebhookRoutes } from './routes/telegramWebhook';
import { apiPayConfigured, sweepPayments } from './lib/payments';
import { sweepRefundRequests } from './lib/refunds';
import { emailEnabled, processEmailQueue } from './lib/email';
import { registrationOpen } from './lib/registrationWindow';
import { loadLegalDocuments } from './lib/legal';
import { MAX_REGULATIONS_BYTES } from './lib/regulations';
import { ensureEventSlugs } from './lib/slug';
import { setMyCommands } from './lib/telegramBot';
import { registrationsRoutes } from './routes/registrations';
import { seasonsRoutes } from './routes/seasons';

// BigInt (telegram_id) is not JSON-serializable by default — render as string.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};

const app = Fastify({
  logger: true,
  // Доверяем только петле: наружу порт не смотрит (HOST=127.0.0.1), запросы
  // приходят от nginx, который ставит X-Forwarded-For. Без этого req.ip был бы
  // всегда 127.0.0.1 — и ограничитель попыток входа стал бы общим на всех.
  trustProxy: '127.0.0.1',
});

// Декораторы request.tgUser и request.admin объявляем на корневом инстансе, а не
// через app.register(): декораторы из зарегистрированного плагина не видны
// роутам, зарегистрированным рядом. Здесь же падаем, если BOT_TOKEN не задан.
setupTelegramAuth(app);
setupAdminAuth(app);
setupAdminJournal(app);

/**
 * Разрешённые источники. В проде — только собственный домен: появилась
 * cookie-сессия админки, и отражать любой Origin (как было с origin: true)
 * больше не стоит. Mini App участников работает с того же домена.
 */
function corsOrigins(): string[] | boolean {
  if (process.env.NODE_ENV !== 'production') return true; // локально Vite на другом порту
  return ['https://fiveandfive.kz', 'https://www.fiveandfive.kz'];
}

async function main() {
  // Оферта и политика ПДн: без них регистрацию не провести — согласие не на что
  // записать. Падаем сразу, а не на первой регистрации.
  // Настройки из админки (цены, регистрация, лимиты, вопросы) — до роутов.
  await startSettings(app.log);
  const legal = await loadLegalDocuments();
  app.log.info(legal, 'Юридические документы загружены');
  // Адреса страниц стартов на сайте: пустые заполняются из названия и года.
  const slugged = await ensureEventSlugs();
  if (slugged > 0) app.log.info({ count: slugged }, 'Стартам присвоены адреса страниц');

  await app.register(cors, { origin: corsOrigins() });
  await app.register(cookie);

  // Общий лимит запросов с одного адреса (2026-11-09). Запись, абонемент и
  // промокоды — свои лимиты на роутах (lib/rateLimit). Next ходит к API с
  // 127.0.0.1 за всех посетителей, поэтому петля — без лимита; снаружи этот адрес
  // не подделать: trustProxy берёт IP только от nginx.
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    allowList: ['127.0.0.1', '::1'],
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: ctx.statusCode,
      error: 'Слишком много запросов. Подождите немного',
      reason: 'rate_limited',
    }),
  });

  // Загрузка файлов из админки: карта трассы (до 5 МБ) и Положение (PDF, до
  // 7 МБ). Лимит плагина — больший из двух, свой лимит каждый проверяет сам.
  // Один файл, без текстовых полей. Плагин регистрируем на корневом инстансе —
  // дочерние плагины с роутами наследуют его декораторы.
  await app.register(multipart, {
    limits: {
      fileSize: Math.max(MAX_ROUTE_IMAGE_BYTES, MAX_REGULATIONS_BYTES),
      files: 1,
      fields: 0,
    },
  });

  /**
   * Раздача загруженных файлов. Наружу это /api/uploads/... — nginx уже
   * проксирует /api/ сюда, отдельный location для картинок не нужен.
   *
   * Кэш навсегда безопасен: имя файла содержит случайный хвост, и замена карты
   * меняет URL (см. lib/routeImages.ts). index/dirlist выключены — по префиксу
   * должно отдаваться только то, что запрошено по точному имени.
   */
  await ensureUploadDirs();
  await app.register(fastifyStatic, {
    root: uploadsRoot(),
    prefix: `${UPLOADS_PREFIX}/`,
    index: false,
    list: false,
    cacheControl: true,
    maxAge: '365d',
    immutable: true,
  });

  // Health check — also verifies DB connectivity.
  app.get('/health', async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', db: 'up', time: new Date().toISOString() };
    } catch {
      return reply.code(503).send({ status: 'degraded', db: 'down' });
    }
  });

  // Участники: авторизация по Telegram initData.
  await app.register(authRoutes);
  await app.register(eventsRoutes);
  await app.register(registrationsRoutes);
  await app.register(seasonsRoutes);
  await app.register(promoRoutes);
  await app.register(ratingRoutes);
  await app.register(seasonSummaryRoutes);
  await app.register(paymentsRoutes);
  await app.register(openingSubscriptionRoutes);
  // Входящие сообщения боту: подписка «узнать об открытии», /start, /stop.
  await app.register(telegramWebhookRoutes);

  // Админка: своя cookie-сессия, к initData участников отношения не имеет.
  // Каждая группа — отдельный плагин, поэтому preHandler requireAdmin внутри
  // них не протекает на роуты участников.
  await app.register(adminSessionRoutes);
  await app.register(adminEventsRoutes);
  await app.register(adminParticipantsRoutes);
  await app.register(adminResultsRoutes);
  await app.register(adminOpeningBroadcastRoutes);
  await app.register(adminRaceAnnouncementsRoutes);
  await app.register(adminPromosRoutes);
  await app.register(adminBroadcastsRoutes);
  await app.register(adminSettingsRoutes);
  await app.register(adminAdminsRoutes);
  await app.register(adminPickupRoutes);
  await app.register(adminFinanceRoutes);

  // Правка в админке, видимая на сайте, — через минуту изменённые страницы
  // уходят в IndexNow (lib/indexnow). Без выкладки: страницы сайта собираются
  // при каждом запросе.
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || reply.statusCode >= 300) return;
    if (/^\/admin\/(events|seasons|settings|faq|results)/.test(req.url)) scheduleIndexNow(app.log);
  });

  // Очередь рассылок из админки: сразу после старта сервера (продолжить
  // прерванную перезапуском) и раз в 30 с — повторы после сбоев.
  const broadcastTimer = setInterval(() => {
    void processBroadcasts(app.log, { retries: true });
    // «Ваши итоги сезона готовы» — та же очередь, по 30 сообщений за проход.
    processSummaryMessages(app.log).catch((err) => app.log.error({ err: String(err) }, 'Итоги сезона: сбой рассылки'));
  }, 30_000);
  broadcastTimer.unref();
  setTimeout(() => void processBroadcasts(app.log, { retries: true }), 5_000).unref();

  // Фоновая сверка оплат: раз в минуту освобождаем места по просроченным
  // счетам и перепроверяем те, по которым не пришёл вебхук. Процесс бэкенда
  // один (pm2), поэтому отдельный планировщик не нужен; PAYMENTS_SWEEP=false
  // выключает сверку, если когда-нибудь появится второй экземпляр.
  let sweepTimer: NodeJS.Timeout | null = null;
  if (process.env.PAYMENTS_SWEEP !== 'false') {
    let running = false;
    const sweep = async () => {
      if (running) return;
      running = true;
      try {
        const stats = await sweepPayments(app.log);
        if (stats.expired || stats.checked) app.log.info(stats, 'Сверка оплат');
        const refunds = await sweepRefundRequests(app.log);
        if (refunds.checked || refunds.resent) app.log.info(refunds, 'Сверка возвратов');
      } catch (err) {
        app.log.error({ err: String(err) }, 'Сверка оплат: сбой');
      } finally {
        running = false;
      }
    };
    sweepTimer = setInterval(sweep, 60_000);
    sweepTimer.unref();
  }

  // Очередь писем: то, что не ушло из-за дневного лимита Brevo (300 в день на
  // бесплатном тарифе) или сбоя, — раз в 10 минут, как освободится лимит.
  let emailTimer: NodeJS.Timeout | null = null;
  if (emailEnabled()) {
    let busy = false;
    emailTimer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await processEmailQueue(app.log);
      } catch (err) {
        app.log.error({ err: String(err) }, 'Очередь писем: сбой');
      } finally {
        busy = false;
      }
    }, 10 * 60_000);
    emailTimer.unref();
    app.log.info('Письма участникам включены (Brevo)');
  }
  if (!registrationOpen()) {
    app.log.warn('Регистрация на старты ЗАКРЫТА (нет оплаты или REGISTRATION_OPEN=false)');
  }
  if (!apiPayConfigured()) {
    app.log.warn('APIPAY_API_KEY не задан — регистрации создаются без счёта Kaspi (заглушка)');
  } else if (!process.env.APIPAY_WEBHOOK_SECRET) {
    app.log.warn('APIPAY_WEBHOOK_SECRET не задан — вебхуки ApiPay отклоняются, оплата подтверждается только опросом');
  }
  if (!process.env.TELEGRAM_WEBHOOK_SECRET) {
    app.log.warn('TELEGRAM_WEBHOOK_SECRET не задан — входящие сообщения боту отклоняются (подписка «узнать об открытии» не работает)');
  } else {
    // Меню команд бота (кнопка «Меню» у поля ввода). Повторный вызов безопасен.
    void setMyCommands([
      { command: 'start', description: 'Главное меню' },
      { command: 'help', description: '❓ Задать вопрос' },
      { command: 'partner', description: '🤝 Стать партнёром' },
      { command: 'stop', description: 'Не присылать новости' },
    ]).then((ok) => !ok && app.log.warn('Не удалось задать меню команд бота'));
  }

  app.addHook('onClose', async () => {
    if (sweepTimer) clearInterval(sweepTimer);
    clearInterval(broadcastTimer);
    if (emailTimer) clearInterval(emailTimer);
    await prisma.$disconnect();
  });

  const port = Number(process.env.PORT ?? 3000);
  // Локально слушаем все интерфейсы (удобно открывать с телефона в той же сети),
  // в проде HOST=127.0.0.1 — наружу API отдаёт nginx по /api/.
  const host = process.env.HOST ?? '0.0.0.0';
  await app.listen({ port, host });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}

main().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
