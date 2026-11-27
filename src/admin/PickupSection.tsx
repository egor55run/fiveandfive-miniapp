import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  getEvents,
  getPickup,
  issuePickup,
  scanPickup,
  searchPickup,
  undoPickup,
  AdminApiError,
  type AdminEvent,
  type PickupCard,
  type PickupSummary,
} from './api';
import { downloadCsv } from './exportCsv';
import { formatDate, formatDateTime } from './helpers';

/**
 * «Выдача» стартовых пакетов (2026-11-27) — для волонтёров, с телефона.
 * Старт → поиск (номер, ФИО, телефон) или QR из билета участника → карточка →
 * «Выдать». Повторно выдать нельзя («Уже выдан: время, кем»); отменить
 * выдачу может только владелец. 16–17 лет — крупно «Нужно согласие родителя».
 * Сканер: камера + jsQR (на iPhone встроенного распознавания QR в браузере нет).
 */

function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(() =>
    typeof navigator !== 'undefined' && !navigator.mediaDevices ? 'Камера недоступна в этом браузере — найдите участника поиском.' : null,
  );

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let done = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      const v = video.current;
      if (done || !v || !ctx) return;
      if (v.readyState >= 2 && v.videoWidth > 0) {
        const w = Math.min(640, v.videoWidth);
        const h = Math.round((v.videoHeight / v.videoWidth) * w);
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(v, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
        if (code?.data) {
          done = true;
          if (navigator.vibrate) navigator.vibrate(80);
          onCode(code.data);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
        raf = requestAnimationFrame(tick);
      })
      .catch(() => setError('Нет доступа к камере. Разрешите камеру для этого сайта или найдите участника поиском.'));
    return () => {
      done = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="pk-scan">
      {error ? <p className="ad-msg ad-msg--error">{error}</p> : <video ref={video} className="pk-scan__video" playsInline muted />}
      <p className="ad-hint">Наведите камеру на QR-код билета в приложении участника.</p>
      <button type="button" className="ad-btn" onClick={onClose}>
        Закрыть камеру
      </button>
    </div>
  );
}

function Card({ c, owner, eventId, busy, onIssue, onUndo }: { c: PickupCard; owner: boolean; eventId: number | null; busy: boolean; onIssue: () => void; onUndo: () => void }) {
  const otherEvent = eventId !== null && c.event.id !== eventId;
  const blocked = c.status !== 'PAID';
  return (
    <div className={`pk-card${c.pickedUpAt ? ' pk-card--done' : ''}`}>
      {c.needsParentConsent && <div className="pk-warn">Нужно согласие родителя{c.age !== null ? ` (${c.age} лет)` : ''}</div>}
      {otherEvent && <div className="pk-alert">Билет на другой старт: {c.event.title}, {formatDate(c.event.date)}</div>}
      <div className="pk-card__head">
        <span className="pk-card__bib">{c.bib ?? '—'}</span>
        <div>
          <div className="pk-card__name">{c.name}</div>
          <div className="ad-hint">
            {[c.distance, c.gender === 'MALE' ? 'М' : c.gender === 'FEMALE' ? 'Ж' : null, c.age !== null ? `${c.age} лет` : null, c.seasonPass ? 'абонемент' : null, c.phone].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>
      {blocked ? (
        <div className="pk-alert">{c.refunded ? 'По записи оформлен возврат — пакет не выдаём' : 'Запись не оплачена или отменена — пакет не выдаём'}</div>
      ) : c.pickedUpAt ? (
        <div className="pk-done">
          Уже выдан: {formatDateTime(c.pickedUpAt)}
          {c.pickedUpBy ? `, ${c.pickedUpBy}` : ''}
          {owner && (
            <button type="button" className="ad-btn ad-btn--sm" disabled={busy} onClick={onUndo}>
              Отменить выдачу
            </button>
          )}
        </div>
      ) : (
        <button type="button" className="ad-btn ad-btn--primary pk-issue" disabled={busy || otherEvent} onClick={onIssue}>
          {busy ? 'Сохраняем…' : 'Выдать'}
        </button>
      )}
    </div>
  );
}

export default function PickupSection({ owner }: { owner: boolean }) {
  const [events, setEvents] = useState<AdminEvent[]>([]);
  const [eventId, setEventId] = useState<number | null>(null);
  const [summary, setSummary] = useState<PickupSummary | null>(null);
  const [q, setQ] = useState('');
  const [cards, setCards] = useState<PickupCard[]>([]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showLeft, setShowLeft] = useState(false);

  useEffect(() => {
    getEvents()
      .then((list) => {
        setEvents(list);
        // По умолчанию — ближайший старт, который ещё не прошёл.
        const now = Date.now() - 12 * 3600_000;
        const next = [...list].filter((e) => new Date(e.date).getTime() >= now).sort((a, b) => +new Date(a.date) - +new Date(b.date))[0];
        setEventId((next ?? list[0])?.id ?? null);
      })
      .catch((err) => setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось загрузить старты' }));
  }, []);

  const loadSummary = useCallback(async (id: number) => {
    try {
      setSummary(await getPickup(id));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось загрузить выдачу' });
    }
  }, []);

  useEffect(() => {
    // Счётчик и список при выборе старта — синхронизация с API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (eventId !== null) void loadSummary(eventId);
  }, [eventId, loadSummary]);

  const search = async () => {
    if (eventId === null || q.trim() === '') return;
    setMsg(null);
    try {
      const res = await searchPickup(eventId, q.trim());
      setCards(res);
      if (res.length === 0) setMsg({ ok: false, text: 'Никого не нашли. Проверьте номер, фамилию или телефон.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Поиск не удался' });
    }
  };

  const onCode = useCallback(async (code: string) => {
    setScanning(false);
    setMsg(null);
    try {
      setCards([await scanPickup(code)]);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось прочитать билет' });
    }
  }, []);

  const replace = (c: PickupCard) => setCards((list) => list.map((x) => (x.registrationId === c.registrationId ? c : x)));

  const issue = async (c: PickupCard) => {
    setBusy(c.registrationId);
    setMsg(null);
    try {
      const r = await issuePickup(c.registrationId);
      replace(r);
      setMsg({ ok: true, text: `Выдано: ${r.name}${r.bib ? `, номер ${r.bib}` : ''}` });
    } catch (err) {
      // 409 — уже выдан или запись не активна: в ответе свежая карточка.
      if (err instanceof AdminApiError) setMsg({ ok: false, text: err.message });
      else setMsg({ ok: false, text: 'Не удалось сохранить выдачу' });
      try {
        const fresh = (await searchPickup(c.event.id, String(c.bib ?? c.name))).find((x) => x.registrationId === c.registrationId);
        if (fresh) replace(fresh);
      } catch {
        // список обновится при следующем поиске
      }
    } finally {
      setBusy(null);
      if (eventId !== null) void loadSummary(eventId);
    }
  };

  const undo = async (c: PickupCard) => {
    if (!window.confirm(`Отменить выдачу пакета: ${c.name}?`)) return;
    setBusy(c.registrationId);
    try {
      replace(await undoPickup(c.registrationId));
      setMsg({ ok: true, text: 'Выдача отменена' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось отменить' });
    } finally {
      setBusy(null);
      if (eventId !== null) void loadSummary(eventId);
    }
  };

  const exportCsv = () => {
    if (!summary) return;
    downloadCsv(
      [
        ['Номер', 'Участник', 'Телефон', 'Дистанция', 'Согласие родителя', 'Выдан', 'Кто выдал'],
        ...summary.rows.map((r) => [r.bib, r.name, r.phone, r.distance, r.needsParentConsent ? 'нужно' : null, r.pickedUpAt ? formatDateTime(r.pickedUpAt) : 'не выдан', r.pickedUpBy]),
      ],
      `vydacha-${summary.event.id}.csv`,
    );
  };

  const left = summary?.rows.filter((r) => !r.pickedUpAt) ?? [];

  return (
    <section className="ad-section pk">
      <header className="ad-section__head">
        <h2>Выдача пакетов</h2>
      </header>

      <div className="pk-controls">
        <select value={eventId ?? ''} onChange={(e) => { setEventId(Number(e.target.value)); setCards([]); }} aria-label="Старт">
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {formatDate(e.date)} — {e.title}
            </option>
          ))}
        </select>
        {summary && (
          <p className="pk-count">
            Выдано <b>{summary.issued}</b> из <b>{summary.total}</b>
          </p>
        )}
        <button type="button" className="ad-btn ad-btn--primary pk-scan-btn" onClick={() => setScanning((v) => !v)}>
          {scanning ? 'Закрыть камеру' : 'Сканировать QR'}
        </button>
        {scanning && <Scanner onCode={(c) => void onCode(c)} onClose={() => setScanning(false)} />}
        <form
          className="pk-search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input type="search" inputMode="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Номер, фамилия или телефон" aria-label="Поиск участника" />
          <button type="submit" className="ad-btn">
            Найти
          </button>
        </form>
      </div>

      {msg && <p className={`ad-msg ${msg.ok ? 'ad-msg--ok' : 'ad-msg--error'}`}>{msg.text}</p>}

      <div className="pk-cards">
        {cards.map((c) => (
          <Card key={c.registrationId} c={c} owner={owner} eventId={eventId} busy={busy === c.registrationId} onIssue={() => void issue(c)} onUndo={() => void undo(c)} />
        ))}
      </div>

      {summary && (
        <div className="ad-card">
          <div className="ad-actions">
            <button type="button" className="ad-btn" onClick={() => setShowLeft((v) => !v)}>
              {showLeft ? 'Скрыть невыданных' : `Не выдано: ${left.length}`}
            </button>
            <button type="button" className="ad-btn" onClick={exportCsv} disabled={summary.rows.length === 0}>
              Скачать CSV
            </button>
          </div>
          {showLeft && (
            <ul className="pk-left">
              {left.map((r) => (
                <li key={r.registrationId}>
                  <b>{r.bib ?? '—'}</b> {r.name}
                  {r.distance ? ` · ${r.distance}` : ''}
                  {r.needsParentConsent ? ' · нужно согласие родителя' : ''}
                </li>
              ))}
              {left.length === 0 && <li>Все пакеты выданы.</li>}
            </ul>
          )}
          <p className="ad-hint">В день старта (7:00–8:00) выдача — только для иногородних, но система город не проверяет и выдачу не блокирует.</p>
        </div>
      )}
    </section>
  );
}
