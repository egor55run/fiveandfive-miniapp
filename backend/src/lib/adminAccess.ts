import { prisma } from '../prisma';
import { adminTelegramIds } from './telegramLogin';

/**
 * Права в админке (2026-11-27).
 *
 * Владелец — telegram_id из ADMIN_TELEGRAM_IDS: все разделы, управление
 * админами, журнал. Остальных админов добавляет владелец (таблица admin_users)
 * с галочками разделов. Проверка — на сервере, на каждом запросе
 * (plugins/adminAuth): адрес → раздел по таблице ниже; адрес, которого в
 * таблице нет, доступен только владельцу (fail-closed).
 */

export const SECTIONS = ['pickup', 'participants', 'events', 'results', 'broadcasts', 'finance', 'settings'] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  pickup: 'Выдача',
  participants: 'Участники',
  events: 'Старты',
  results: 'Результаты',
  broadcasts: 'Рассылки',
  finance: 'Финансы',
  settings: 'Настройки',
};

export type AdminAccess = { owner: boolean; sections: Section[]; name: string | null };

export async function adminAccess(telegramId: number): Promise<AdminAccess | null> {
  if (adminTelegramIds().has(telegramId)) {
    const u = await prisma.user.findUnique({ where: { telegramId: BigInt(telegramId) }, select: { firstName: true, lastName: true } });
    return { owner: true, sections: [...SECTIONS], name: u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : 'Владелец' };
  }
  const a = await prisma.adminUser.findUnique({ where: { telegramId: BigInt(telegramId) } });
  if (!a) return null;
  return { owner: false, sections: a.sections.filter((s): s is Section => (SECTIONS as readonly string[]).includes(s)), name: a.name };
}

/** Кому разрешён адрес: любой админ, раздел или только владелец. */
type Need = 'any' | 'owner' | Section;

const RULES: [method: string | '*', pattern: RegExp, need: Need][] = [
  ['*', /^\/admin\/(me|session)$/, 'any'],
  // Списки стартов и сезонов нужны всем разделам (выбор старта).
  ['GET', /^\/admin\/events$/, 'any'],
  ['GET', /^\/admin\/seasons$/, 'any'],

  ['*', /^\/admin\/pickup(\/|$)/, 'pickup'],

  ['*', /^\/admin\/events\/:id\/participants$/, 'participants'],
  ['*', /^\/admin\/events\/:id\/assign-bibs$/, 'participants'],
  ['*', /^\/admin\/events\/:id\/audit$/, 'participants'],
  ['*', /^\/admin\/registrations\/:id(\/(bib|participant))?$/, 'participants'],
  ['*', /^\/admin\/users\//, 'participants'],

  // Возвраты — деньги: раздел «Финансы».
  ['*', /^\/admin\/registrations\/:id\/refund$/, 'finance'],
  ['*', /^\/admin\/refund-requests\//, 'finance'],
  ['*', /^\/admin\/finance$/, 'finance'],

  ['*', /^\/admin\/events\/:id\/results(\/|$)/, 'results'],
  ['*', /^\/admin\/results\//, 'results'],
  ['*', /^\/admin\/seasons\/:id\/summary$/, 'results'],

  ['POST', /^\/admin\/events$/, 'events'],
  ['*', /^\/admin\/events\/:id$/, 'events'],
  ['*', /^\/admin\/events\/:id\/(route-maps|theme|regulations|announcement)(\/|$)/, 'events'],

  ['*', /^\/admin\/broadcasts(\/|$)/, 'broadcasts'],
  ['*', /^\/admin\/opening-subscribers(\/|$)/, 'broadcasts'],

  ['*', /^\/admin\/(settings|faq)$/, 'settings'],
  ['*', /^\/admin\/promo-codes(\/|$)/, 'settings'],
  ['*', /^\/admin\/seasons\/:id$/, 'settings'],

  // Управление админами и журнал — только владелец.
  ['*', /^\/admin\/(admins|journal)(\/|$)/, 'owner'],
];

export function needFor(method: string, route: string): Need {
  for (const [m, re, need] of RULES) if ((m === '*' || m === method) && re.test(route)) return need;
  return 'owner';
}

export function allowed(access: AdminAccess, need: Need): boolean {
  if (access.owner) return true;
  if (need === 'any') return true;
  if (need === 'owner') return false;
  return access.sections.includes(need);
}

/** Имена админов для журнала: telegram_id → имя. */
export async function adminNames(ids: bigint[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids.map(String))];
  const admins = await prisma.adminUser.findMany({ where: { telegramId: { in: uniq.map(BigInt) } } });
  for (const a of admins) out.set(String(a.telegramId), a.name);
  const users = await prisma.user.findMany({ where: { telegramId: { in: uniq.filter((id) => !out.has(id)).map(BigInt) } }, select: { telegramId: true, firstName: true, lastName: true } });
  for (const u of users) out.set(String(u.telegramId), [u.firstName, u.lastName].filter(Boolean).join(' '));
  for (const id of uniq) {
    if (id === '0') out.set(id, 'ApiPay (автоматически)');
    else if (!out.has(id)) out.set(id, adminTelegramIds().has(Number(id)) ? 'Владелец' : `id ${id}`);
    else if (adminTelegramIds().has(Number(id))) out.set(id, `${out.get(id)} (владелец)`);
  }
  return out;
}
