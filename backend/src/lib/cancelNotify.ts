import type { User } from '@prisma/client';
import { prisma } from '../prisma';
import { deliverEmail } from './email';
import { cancelEmail } from './emailTemplates';
import { deliver } from './notify';
import { escapeHtml, type InlineButton } from './telegramBot';

/**
 * Сообщения об отмене (решение пользователя 2026-11-28), бот + письмо, если
 * указан email:
 *  - счёт истёк (не оплачен за 30 минут), место освобождено — с кнопкой
 *    «Зарегистрироваться»;
 *  - запись отменена организатором без возврата — с кнопкой «Задать вопрос».
 * Ничего не бросает: отправка не должна мешать отмене.
 */

const APP_URL = (process.env.APP_URL ?? 'https://fiveandfive.kz').replace(/\/+$/, '');
const BOT = (process.env.BOT_USERNAME?.trim() || 'fiveandfive_run_bot').replace(/^@/, '');
type Logger = { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };

/** button — для письма (ссылка); botButton — для бота, если отличается: ссылку на самого бота Telegram не принимает. */
export type CancelParts = { subject: string; title: string; lines: string[]; button: { text: string; url: string }; botButton?: InlineButton };

/** Счёт истёк: старт или абонемент. */
export function expiredParts(target: { kind: 'race'; title: string; slug: string | null } | { kind: 'pass' }): CancelParts {
  if (target.kind === 'pass') {
    return {
      subject: 'Счёт на абонемент 5&5 истёк',
      title: 'Счёт истёк',
      lines: [
        'Счёт на оплату абонемента 5&5 истёк, и места на стартах сезона освобождены.',
        'Если вы ещё хотите оформить абонемент, сделайте это заново, пока есть места.',
      ],
      button: { text: 'Оформить абонемент', url: `${APP_URL}/app` },
    };
  }
  return {
    subject: `Счёт истёк: «${target.title}»`,
    title: 'Счёт истёк',
    lines: [
      `Счёт на оплату участия в «${target.title}» истёк, и место освобождено.`,
      'Если вы ещё хотите участвовать, зарегистрируйтесь заново, пока есть места.',
    ],
    button: { text: 'Зарегистрироваться', url: target.slug ? `${APP_URL}/app?race=${encodeURIComponent(target.slug)}` : `${APP_URL}/app` },
  };
}

/** Запись отменена организатором без возврата. */
export function organizerCancelParts(title: string): CancelParts {
  return {
    subject: `Запись отменена: «${title}»`,
    title: 'Запись отменена',
    lines: [`Ваша запись на «${title}» отменена.`, 'Если это ошибка, напишите нам в бот через «Задать вопрос».'],
    button: { text: 'Задать вопрос', url: `https://t.me/${BOT}?start=ask` },
    botButton: { text: '❓ Задать вопрос', callback_data: 'ask' },
  };
}

export function cancelTelegramText(p: CancelParts): string {
  return [`❌ <b>${escapeHtml(p.title)}</b>`, '', ...p.lines.map(escapeHtml)].join('\n');
}

async function send(user: User, eventId: number | null, kind: 'INVOICE_EXPIRED' | 'REGISTRATION_CANCELLED', p: CancelParts, log?: Logger) {
  try {
    await deliver({ userId: user.id, telegramId: user.telegramId, eventId, kind, text: cancelTelegramText(p), button: p.botButton ?? p.button, log });
    await deliverEmail({ userId: user.id, eventId, kind, to: user.email, toName: user.firstName, message: cancelEmail({ firstName: user.firstName, parts: p }), log });
  } catch (err) {
    log?.warn({ userId: user.id, kind, err: err instanceof Error ? err.message : String(err) }, 'Не удалось сообщить об отмене');
  }
}

/** Счёт истёк и место освобождено (lib/payments.finishUnpaid). */
export async function notifyInvoiceExpired(target: { registrationId: number } | { seasonPassId: number }, log?: Logger): Promise<void> {
  try {
    if ('registrationId' in target) {
      const r = await prisma.registration.findUnique({ where: { id: target.registrationId }, include: { user: true, event: true } });
      if (!r) return;
      await send(r.user, r.eventId, 'INVOICE_EXPIRED', expiredParts({ kind: 'race', title: r.event.title, slug: r.event.slug }), log);
    } else {
      const pass = await prisma.seasonPass.findUnique({ where: { id: target.seasonPassId }, include: { user: true } });
      if (!pass) return;
      await send(pass.user, null, 'INVOICE_EXPIRED', expiredParts({ kind: 'pass' }), log);
    }
  } catch (err) {
    log?.warn({ err: err instanceof Error ? err.message : String(err) }, 'Не удалось сообщить об истёкшем счёте');
  }
}

/** Организатор поставил записи «Отменено» (без возврата). */
export async function notifyCancelledByOrganizer(registrationId: number, log?: Logger): Promise<void> {
  const r = await prisma.registration.findUnique({ where: { id: registrationId }, include: { user: true, event: true } });
  if (!r) return;
  await send(r.user, r.eventId, 'REGISTRATION_CANCELLED', organizerCancelParts(r.event.title), log);
}
