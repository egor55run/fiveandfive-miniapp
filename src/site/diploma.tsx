import { ImageResponse } from 'next/og';
import { formatRunTime } from '../lib/rating';
import { assets } from './og';

/**
 * Электронный диплом финишёра (2026-11-27): PNG 9:16 для сторис и лист A4
 * (из него же собирается PDF). Данные — GET /diplomas/<токен> бэкенда.
 */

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

const INK = '#15130F';
const PAPER = '#F2EEE7';
const ORANGE = '#FF6A13';
const ORANGE_TEXT = '#C4470A';
const MUTED = '#5E574D';
const UNBOUNDED = 'Unbounded Cyr, Unbounded';
const MONTSERRAT = 'Montserrat Cyr, Montserrat';

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Almaty' });
const of = (p: number | null, n: number) => (p === null ? '—' : n > 1 ? `${p} из ${n}` : String(p));

export async function diplomaImage(d: DiplomaData, format: 'story' | 'a4', headers: Record<string, string> = {}) {
  const { logo, fonts } = await assets();
  const story = format === 'story';
  const W = story ? 1080 : 1240;
  const H = story ? 1920 : 1754;
  const pad = story ? 90 : 110;
  const nameSize = d.name.length > 22 ? (story ? 70 : 76) : story ? 92 : 100;
  const rows: [string, string][] = [
    ['Место в абсолюте', of(d.place, d.of)],
    ...(d.gender ? ([[d.gender === 'FEMALE' ? 'Среди женщин' : 'Среди мужчин', of(d.genderPlace, d.genderOf)]] as [string, string][]) : []),
  ];
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, fontFamily: MONTSERRAT, padding: `${story ? 110 : 120}px ${pad}px 0` }}>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <img src={logo} width={story ? 277 : 308} height={story ? 180 : 200} alt="" />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: story ? 70 : 64, fontFamily: UNBOUNDED, fontSize: story ? 44 : 46, letterSpacing: 4, color: ORANGE_TEXT }}>
          ДИПЛОМ ФИНИШЁРА
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', textAlign: 'center', marginTop: story ? 40 : 36, fontFamily: UNBOUNDED, fontSize: nameSize, lineHeight: 1.08, color: INK }}>
          {d.name}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: story ? 44 : 40, fontSize: story ? 38 : 40, lineHeight: 1.35, color: MUTED }}>
          <div style={{ display: 'flex', textAlign: 'center' }}>{d.stage ? `Этап ${d.stage} · ${d.event}` : d.event}</div>
          <div style={{ display: 'flex' }}>{`${dateFmt.format(new Date(d.date))} · ${d.distance}`}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: story ? 70 : 60 }}>
          <div style={{ display: 'flex', fontSize: story ? 34 : 34, color: MUTED }}>Время</div>
          <div style={{ display: 'flex', fontFamily: UNBOUNDED, fontSize: story ? 150 : 150, color: INK, lineHeight: 1.05 }}>{formatRunTime(d.time)}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 30, marginTop: story ? 60 : 56 }}>
          {rows.map(([label, value]) => (
            <div key={label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: story ? 420 : 460, padding: '30px 20px', background: '#FFFFFF', borderRadius: 28 }}>
              <div style={{ display: 'flex', fontFamily: UNBOUNDED, fontSize: story ? 64 : 64, color: INK }}>{value}</div>
              <div style={{ display: 'flex', marginTop: 8, fontSize: 30, color: MUTED }}>{label}</div>
            </div>
          ))}
        </div>
        <div style={{ flex: 1, display: 'flex' }} />
        <div style={{ display: 'flex', alignItems: 'center', margin: `0 -${pad}px`, height: story ? 170 : 150, padding: `0 ${pad}px`, background: INK, color: '#FF8A3D', fontFamily: UNBOUNDED, fontSize: story ? 40 : 38 }}>
          <div style={{ width: 24, height: 24, borderRadius: 12, background: ORANGE, marginRight: 26 }} />
          fiveandfive.kz
        </div>
      </div>
    ),
    { width: W, height: H, fonts, headers },
  );
}
