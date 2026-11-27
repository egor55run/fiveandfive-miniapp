import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '../prisma';

/**
 * Электронный диплом финишёра (2026-11-27): у каждого финиша после публикации
 * результатов его дистанции. Картинку (PNG 9:16) и PDF рисует сайт
 * (/diplom/<токен>), данные — отсюда. Токен = id результата + подпись: по
 * ссылке не перебрать чужие дипломы, внутренний id наружу не виден как число.
 */

const APP_URL = (process.env.APP_URL ?? 'https://fiveandfive.kz').replace(/\/+$/, '');

function secret(): string {
  return process.env.DIPLOMA_SECRET?.trim() || `diploma:${process.env.BOT_TOKEN ?? 'dev'}`;
}
const sign = (id: number) => createHmac('sha256', secret()).update(`diploma:${id}`).digest('base64url').slice(0, 16);

export function diplomaToken(resultId: number): string {
  return `${resultId.toString(36)}-${sign(resultId)}`;
}
export const diplomaUrl = (resultId: number) => `${APP_URL}/diplom/${diplomaToken(resultId)}`;

function parse(token: string): number | null {
  const m = token.match(/^([0-9a-z]{1,10})-([A-Za-z0-9_-]{16})$/);
  if (!m) return null;
  const id = parseInt(m[1], 36);
  const want = Buffer.from(sign(id));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

export type DiplomaData = {
  name: string;
  event: string;
  date: string;
  distance: string;
  time: number;
  place: number | null;
  of: number;
  genderPlace: number | null;
  genderOf: number;
  gender: 'MALE' | 'FEMALE' | null;
  stage: number | null;
};

/** Данные диплома; null — нет такого финиша или результаты ещё не опубликованы. */
export async function diplomaData(token: string): Promise<DiplomaData | null> {
  const id = parse(token);
  if (id === null) return null;
  const r = await prisma.result.findUnique({
    where: { id },
    include: { user: true, event: true, eventDistance: true },
  });
  if (!r || r.status !== 'FINISHED' || r.finishTime === null) return null;
  const published = r.eventDistance ? r.eventDistance.resultsPublishedAt !== null : r.event.resultsPublishedAt !== null;
  if (!published) return null;
  const same = { eventId: r.eventId, eventDistanceId: r.eventDistanceId, status: 'FINISHED' as const, finishTime: { not: null } };
  const of = await prisma.result.count({ where: same });
  const genderOf = r.user.gender ? await prisma.result.count({ where: { ...same, user: { gender: r.user.gender } } }) : 0;
  let stage: number | null = null;
  if (r.event.seasonId !== null) {
    const events = await prisma.event.findMany({ where: { seasonId: r.event.seasonId }, orderBy: { date: 'asc' }, select: { id: true, stageNumber: true } });
    const i = events.findIndex((e) => e.id === r.eventId);
    stage = events[i]?.stageNumber ?? i + 1;
  }
  return {
    name: [r.user.firstName, r.user.lastName].filter(Boolean).join(' '),
    event: r.event.title,
    date: r.event.date.toISOString(),
    distance: r.eventDistance?.label ?? r.event.distance,
    time: r.finishTime,
    place: r.place,
    of,
    genderPlace: r.genderPlace,
    genderOf,
    gender: r.user.gender,
    stage,
  };
}
