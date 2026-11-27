import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { adminOf, requireAdmin } from '../../plugins/adminAuth';
import { SECTIONS, SECTION_LABEL, adminNames } from '../../lib/adminAccess';
import { adminTelegramIds } from '../../lib/telegramLogin';
import { writeAudit, type AuditAction } from '../../lib/audit';

/**
 * Админы и журнал (2026-11-27) — только владелец (правило в lib/adminAccess).
 * Добавить админа: @username участника (он хотя бы раз открывал бот или
 * приложение) или числовой Telegram ID, и галочки разделов.
 */

const sectionsSchema = z.array(z.enum(SECTIONS)).min(1, 'Отметьте хотя бы один раздел');

async function resolveAccount(raw: string): Promise<{ telegramId: bigint; name: string; username: string | null } | string> {
  const v = raw.trim();
  if (/^\d{5,15}$/.test(v)) {
    const u = await prisma.user.findUnique({ where: { telegramId: BigInt(v) } });
    return { telegramId: BigInt(v), name: u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : `Telegram ${v}`, username: u?.username ?? null };
  }
  const username = v.replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '');
  if (!/^[A-Za-z0-9_]{4,32}$/.test(username)) return 'Укажите @username или числовой Telegram ID';
  const u = await prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } } });
  if (!u?.telegramId) return `@${username} не найден: попросите его открыть бот или приложение 5&5 и попробуйте снова — или укажите числовой Telegram ID`;
  return { telegramId: u.telegramId, name: [u.firstName, u.lastName].filter(Boolean).join(' '), username: u.username };
}

const audit = (req: FastifyRequest, subject: string, changes: Record<string, [string | null, string | null]>, action: AuditAction = 'admin.update') =>
  prisma.$transaction((tx) => writeAudit(tx, { adminTelegramId: adminOf(req).telegramId, action, subject, changes }));

const sectionsText = (s: string[]) => s.map((x) => SECTION_LABEL[x as keyof typeof SECTION_LABEL] ?? x).join(', ') || '—';

export async function adminAdminsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAdmin);

  /** GET /admin/admins — владелец(ы) из настроек и добавленные админы. */
  app.get('/admin/admins', async () => {
    const owners = [...adminTelegramIds()];
    const names = await adminNames(owners.map((id) => BigInt(id)));
    const list = await prisma.adminUser.findMany({ orderBy: { createdAt: 'asc' } });
    return {
      sections: SECTIONS.map((id) => ({ id, label: SECTION_LABEL[id] })),
      owners: owners.map((id) => ({ telegramId: String(id), name: names.get(String(id)) ?? 'Владелец' })),
      admins: list.map((a) => ({ id: a.id, telegramId: String(a.telegramId), name: a.name, username: a.username, sections: a.sections, createdAt: a.createdAt })),
    };
  });

  /** POST /admin/admins — добавить админа. */
  app.post('/admin/admins', async (req, reply) => {
    const body = z.object({ account: z.string().min(1).max(100), name: z.string().trim().max(80).optional(), sections: sectionsSchema }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? 'Проверьте поля' });
    const acc = await resolveAccount(body.data.account);
    if (typeof acc === 'string') return reply.code(400).send({ error: acc });
    if (adminTelegramIds().has(Number(acc.telegramId))) return reply.code(409).send({ error: 'Это владелец — у него и так все права' });
    if (await prisma.adminUser.findUnique({ where: { telegramId: acc.telegramId } })) return reply.code(409).send({ error: 'Этот аккаунт уже админ' });
    const name = body.data.name || acc.name;
    const a = await prisma.adminUser.create({
      data: { telegramId: acc.telegramId, name, username: acc.username, sections: body.data.sections, createdBy: BigInt(adminOf(req).telegramId) },
    });
    await audit(req, `Админ ${name}`, { разделы: [null, sectionsText(a.sections)] }, 'admin.add');
    return { id: a.id };
  });

  /** PATCH /admin/admins/:id — разделы и имя. */
  app.patch<{ Params: { id: string } }>('/admin/admins/:id', async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), sections: sectionsSchema.optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? 'Проверьте поля' });
    const before = await prisma.adminUser.findUnique({ where: { id: Number(req.params.id) } });
    if (!before) return reply.code(404).send({ error: 'Админ не найден' });
    const a = await prisma.adminUser.update({ where: { id: before.id }, data: body.data });
    await audit(req, `Админ ${a.name}`, {
      ...(body.data.sections ? { разделы: [sectionsText(before.sections), sectionsText(a.sections)] as [string, string] } : {}),
      ...(body.data.name && body.data.name !== before.name ? { имя: [before.name, a.name] as [string, string] } : {}),
    });
    return { ok: true };
  });

  /** DELETE /admin/admins/:id — убрать админа; его сессии закрываются сразу. */
  app.delete<{ Params: { id: string } }>('/admin/admins/:id', async (req, reply) => {
    const a = await prisma.adminUser.findUnique({ where: { id: Number(req.params.id) } });
    if (!a) return reply.code(404).send({ error: 'Админ не найден' });
    await prisma.$transaction([
      prisma.adminUser.delete({ where: { id: a.id } }),
      prisma.adminSession.deleteMany({ where: { telegramId: a.telegramId } }),
    ]);
    await audit(req, `Админ ${a.name}`, { разделы: [sectionsText(a.sections), null] }, 'admin.remove');
    return { ok: true };
  });

  /** GET /admin/journal?admin=&before=&limit= — журнал действий, свежие сверху. */
  app.get<{ Querystring: { admin?: string; before?: string; limit?: string } }>('/admin/journal', async (req) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 300);
    const before = Number(req.query.before);
    const rows = await prisma.adminAuditLog.findMany({
      where: {
        ...(req.query.admin && /^\d+$/.test(req.query.admin) ? { adminTelegramId: BigInt(req.query.admin) } : {}),
        ...(Number.isInteger(before) && before > 0 ? { id: { lt: before } } : {}),
      },
      orderBy: { id: 'desc' },
      take: limit,
    });
    const names = await adminNames(rows.map((r) => r.adminTelegramId));
    const eventIds = [...new Set(rows.map((r) => r.eventId).filter((x): x is number => x !== null))];
    const events = new Map((await prisma.event.findMany({ where: { id: { in: eventIds } }, select: { id: true, title: true } })).map((e) => [e.id, e.title]));
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      admin: { telegramId: String(r.adminTelegramId), name: names.get(String(r.adminTelegramId)) ?? String(r.adminTelegramId) },
      action: r.action,
      event: r.eventId ? events.get(r.eventId) ?? null : null,
      subject: r.subject,
      changes: r.changes,
    }));
  });
}
