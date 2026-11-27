import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../prisma';

/**
 * Журнал действий (2026-11-27): у части действий запись подробная — пишется
 * в той же транзакции, что и изменение (участники, номера, возвраты,
 * результаты, настройки, выдача, админы). Остальные успешные изменения из
 * админки пишем здесь одной строкой: кто, когда, что (по адресу), какой старт.
 */

/** Эти адреса уже пишут подробную запись — общую не дублируем. */
const DETAILED: RegExp[] = [
  /^\/admin\/session$/,
  /^\/admin\/events\/:id\/participants$/,
  /^\/admin\/registrations\/:id(\/(bib|participant|refund))?$/,
  /^\/admin\/users\/merge$/,
  /^\/admin\/events\/:id\/results(\/(import|publish))?$/,
  /^\/admin\/seasons\/:id$/,
  /^\/admin\/broadcasts\/:id\/send$/,
  /^\/admin\/settings$/,
  /^\/admin\/faq$/,
  /^\/admin\/admins(\/|$)/,
  /^\/admin\/pickup\//,
];

const LABELS: [method: string, pattern: RegExp, label: string][] = [
  ['POST', /^\/admin\/events$/, 'Создан старт'],
  ['PATCH', /^\/admin\/events\/:id$/, 'Изменён старт'],
  ['POST', /^\/admin\/events\/:id\/route-maps$/, 'Добавлена карта трассы'],
  ['PUT', /^\/admin\/events\/:id\/route-maps$/, 'Изменены карты трассы'],
  ['DELETE', /^\/admin\/events\/:id\/route-maps\/:mapId$/, 'Удалена карта трассы'],
  ['POST', /^\/admin\/events\/:id\/theme\/:kind$/, 'Загружено оформление старта'],
  ['DELETE', /^\/admin\/events\/:id\/theme\/:kind$/, 'Удалено оформление старта'],
  ['POST', /^\/admin\/events\/:id\/regulations$/, 'Загружено положение'],
  ['DELETE', /^\/admin\/events\/:id\/regulations$/, 'Удалено положение'],
  ['POST', /^\/admin\/events\/:id\/announcement$/, 'Анонс старта'],
  ['POST', /^\/admin\/events\/:id\/assign-bibs$/, 'Выданы номера оплатившим'],
  ['POST', /^\/admin\/events\/:id\/results\/unpublish$/, 'Результаты сняты с публикации'],
  ['DELETE', /^\/admin\/results\/:id$/, 'Удалён результат'],
  ['POST', /^\/admin\/seasons\/:id\/summary$/, 'Подведены итоги сезона'],
  ['POST', /^\/admin\/refund-requests\/:id\/retry$/, 'Повтор возврата'],
  ['POST', /^\/admin\/refund-requests\/:id\/dismiss$/, 'Убрана неудачная попытка возврата'],
  ['POST', /^\/admin\/promo-codes$/, 'Создан промокод'],
  ['PATCH', /^\/admin\/promo-codes\/:id$/, 'Изменён промокод'],
  ['POST', /^\/admin\/broadcasts$/, 'Создана рассылка'],
  ['PATCH', /^\/admin\/broadcasts\/:id$/, 'Изменена рассылка'],
  ['DELETE', /^\/admin\/broadcasts\/:id$/, 'Удалена рассылка'],
  ['POST', /^\/admin\/broadcasts\/:id\/test$/, 'Тест рассылки себе'],
  ['POST', /^\/admin\/broadcasts\/:id\/cancel$/, 'Рассылка остановлена'],
  ['POST', /^\/admin\/broadcasts\/:id\/photo$/, 'Фото к рассылке'],
  ['DELETE', /^\/admin\/broadcasts\/:id\/photo$/, 'Фото к рассылке удалено'],
  ['POST', /^\/admin\/opening-subscribers\/broadcast$/, 'Рассылка «регистрация открыта»'],
];

export function setupAdminJournal(app: FastifyInstance) {
  app.addHook('onResponse', async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (reply.statusCode >= 300 || !req.admin) return;
    const route = req.routeOptions?.url ?? '';
    if (!route.startsWith('/admin/') || DETAILED.some((re) => re.test(route))) return;
    const label = LABELS.find(([m, re]) => m === req.method && re.test(route))?.[2] ?? `${req.method} ${route}`;
    const params = (req.params ?? {}) as Record<string, string>;
    const eventId = route.startsWith('/admin/events/:id') ? Number(params.id) || null : null;
    const ids = Object.entries(params).filter(([k]) => k !== 'id' || !eventId).map(([k, v]) => `${k}=${v}`).join(', ');
    try {
      await prisma.adminAuditLog.create({
        data: {
          adminTelegramId: BigInt(req.admin.telegramId),
          action: 'api.call',
          eventId,
          subject: ids ? `${label} (${ids})` : label,
          changes: {},
        },
      });
    } catch (err) {
      req.log.warn({ err: String(err), route }, 'Журнал: не удалось записать действие');
    }
  });
}
