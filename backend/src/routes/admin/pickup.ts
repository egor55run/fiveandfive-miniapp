import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { adminOf, requireAdmin } from '../../plugins/adminAuth';
import { ADULT_AGE, ageOnStartDay } from '../../lib/eligibility';
import { personLabel, writeAudit } from '../../lib/audit';
import { adminNames } from '../../lib/adminAccess';

/**
 * Выдача стартовых пакетов (2026-11-27), раздел «Выдача».
 * Поиск по номеру, ФИО или телефону; QR из билета в приложении
 * («fiveandfive://ticket/<id>»); «Выдать» — один раз, время и кто выдал;
 * отменить выдачу может только владелец. 16–17 лет — предупреждение «Нужно
 * согласие родителя». Город не проверяем и выдачу никому не блокируем:
 * в день старта панель работает так же, как в дни выдачи.
 */

const regInclude = { user: true, distance: true, event: { select: { id: true, title: true, date: true } } } satisfies Prisma.RegistrationInclude;
type Reg = Prisma.RegistrationGetPayload<{ include: typeof regInclude }>;

/** Запись, по которой выдаём пакет: оплачена или добавлена вручную. */
const active = (r: Pick<Reg, 'paymentStatus'>) => r.paymentStatus === 'PAID';

async function card(r: Reg) {
  const age = r.user.birthDate ? ageOnStartDay(r.user.birthDate, r.event.date) : null;
  const by = r.pickedUpBy !== null ? (await adminNames([r.pickedUpBy])).get(String(r.pickedUpBy)) ?? null : null;
  return {
    registrationId: r.id,
    event: { id: r.event.id, title: r.event.title, date: r.event.date },
    bib: r.bibNumber,
    name: personLabel(r.user),
    gender: r.user.gender,
    phone: r.user.phone,
    distance: r.distance?.label ?? null,
    age,
    needsParentConsent: age !== null && age < ADULT_AGE,
    seasonPass: r.seasonPassId !== null,
    status: r.paymentStatus,
    refunded: r.refundedAt !== null,
    pickedUpAt: r.pickedUpAt,
    pickedUpBy: by,
  };
}

const digits = (s: string) => s.replace(/\D/g, '');

export async function adminPickupRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAdmin);

  /** GET /admin/pickup/:eventId — счётчик, невыданные и все записи (для CSV). */
  app.get<{ Params: { eventId: string } }>('/admin/pickup/:eventId', async (req, reply) => {
    const eventId = Number(req.params.eventId);
    const event = Number.isInteger(eventId) ? await prisma.event.findUnique({ where: { id: eventId } }) : null;
    if (!event) return reply.code(404).send({ error: 'Старт не найден' });
    const regs = await prisma.registration.findMany({
      where: { eventId, paymentStatus: 'PAID' },
      include: regInclude,
      orderBy: [{ bibNumber: 'asc' }, { id: 'asc' }],
    });
    const names = await adminNames(regs.map((r) => r.pickedUpBy).filter((x): x is bigint => x !== null));
    const rows = regs.map((r) => {
      const age = r.user.birthDate ? ageOnStartDay(r.user.birthDate, event.date) : null;
      return {
        registrationId: r.id,
        bib: r.bibNumber,
        name: personLabel(r.user),
        phone: r.user.phone,
        distance: r.distance?.label ?? null,
        needsParentConsent: age !== null && age < ADULT_AGE,
        pickedUpAt: r.pickedUpAt,
        pickedUpBy: r.pickedUpBy !== null ? names.get(String(r.pickedUpBy)) ?? null : null,
      };
    });
    return { event: { id: event.id, title: event.title, date: event.date }, total: rows.length, issued: rows.filter((r) => r.pickedUpAt).length, rows };
  });

  /** GET /admin/pickup/:eventId/search?q= — номер, ФИО или телефон. */
  app.get<{ Params: { eventId: string }; Querystring: { q?: string } }>('/admin/pickup/:eventId/search', async (req, reply) => {
    const eventId = Number(req.params.eventId);
    const q = (req.query.q ?? '').trim();
    if (!Number.isInteger(eventId) || q.length === 0) return reply.code(400).send({ error: 'Введите номер, фамилию или телефон' });
    const d = digits(q);
    const or: Prisma.RegistrationWhereInput[] = [];
    if (/^\d{1,6}$/.test(q)) or.push({ bibNumber: Number(q) });
    if (d.length >= 4) or.push({ user: { phone: { contains: d.slice(-10) } } });
    const words = q.split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w));
    if (words.length > 0) {
      or.push({ AND: words.map((w) => ({ OR: [{ user: { lastName: { contains: w, mode: 'insensitive' as const } } }, { user: { firstName: { contains: w, mode: 'insensitive' as const } } }] })) });
    }
    if (or.length === 0) return [];
    const regs = await prisma.registration.findMany({ where: { eventId, OR: or }, include: regInclude, take: 20, orderBy: { bibNumber: 'asc' } });
    return Promise.all(regs.map(card));
  });

  /** GET /admin/pickup/scan?code= — участник по QR из билета. */
  app.get<{ Querystring: { code?: string } }>('/admin/pickup/scan', async (req, reply) => {
    const m = (req.query.code ?? '').trim().match(/^fiveandfive:\/\/ticket\/(\d+)$/);
    if (!m) return reply.code(400).send({ error: 'Это не QR-код билета 5&5' });
    const r = await prisma.registration.findUnique({ where: { id: Number(m[1]) }, include: regInclude });
    if (!r) return reply.code(404).send({ error: 'Билет не найден' });
    return card(r);
  });

  /** POST /admin/pickup/:registrationId/issue — «Выдать». Повторно — нельзя. */
  app.post<{ Params: { registrationId: string } }>('/admin/pickup/:registrationId/issue', async (req, reply) => {
    const id = Number(req.params.registrationId);
    const r = Number.isInteger(id) ? await prisma.registration.findUnique({ where: { id }, include: regInclude }) : null;
    if (!r) return reply.code(404).send({ error: 'Запись не найдена' });
    if (!active(r)) return reply.code(409).send({ error: r.refundedAt ? 'По этой записи оформлен возврат — пакет не выдаём' : 'Запись не оплачена или отменена — пакет не выдаём', card: await card(r) });
    const adminId = adminOf(req).telegramId;
    const res = await prisma.$transaction(async (tx) => {
      const upd = await tx.registration.updateMany({ where: { id, pickedUpAt: null }, data: { pickedUpAt: new Date(), pickedUpBy: BigInt(adminId) } });
      if (upd.count === 1) {
        await writeAudit(tx, {
          adminTelegramId: adminId,
          action: 'pickup.issue',
          eventId: r.eventId,
          registrationId: r.id,
          userId: r.userId,
          subject: personLabel(r.user),
          changes: { 'стартовый пакет': [null, `выдан${r.bibNumber ? `, номер ${r.bibNumber}` : ''}`] },
        });
      }
      return upd.count;
    });
    const fresh = await prisma.registration.findUniqueOrThrow({ where: { id }, include: regInclude });
    if (res !== 1) return reply.code(409).send({ error: 'Уже выдан', card: await card(fresh) });
    return card(fresh);
  });

  /** POST /admin/pickup/:registrationId/undo — отменить выдачу (только владелец). */
  app.post<{ Params: { registrationId: string } }>('/admin/pickup/:registrationId/undo', async (req, reply) => {
    if (!adminOf(req).owner) return reply.code(403).send({ error: 'Отменить выдачу может только владелец' });
    const id = Number(req.params.registrationId);
    const r = Number.isInteger(id) ? await prisma.registration.findUnique({ where: { id }, include: regInclude }) : null;
    if (!r) return reply.code(404).send({ error: 'Запись не найдена' });
    if (!r.pickedUpAt) return reply.code(409).send({ error: 'Пакет ещё не выдан' });
    const when = r.pickedUpAt.toISOString();
    await prisma.$transaction(async (tx) => {
      await tx.registration.update({ where: { id }, data: { pickedUpAt: null, pickedUpBy: null } });
      await writeAudit(tx, {
        adminTelegramId: adminOf(req).telegramId,
        action: 'pickup.undo',
        eventId: r.eventId,
        registrationId: r.id,
        userId: r.userId,
        subject: personLabel(r.user),
        changes: { 'стартовый пакет': [`выдан ${when}`, 'выдача отменена'] },
      });
    });
    return card(await prisma.registration.findUniqueOrThrow({ where: { id }, include: regInclude }));
  });
}
