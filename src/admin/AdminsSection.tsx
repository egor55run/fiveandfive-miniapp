import { useCallback, useEffect, useState } from 'react';
import { addAdmin, getAdmins, removeAdmin, updateAdmin, type AdminSection, type AdminsResponse } from './api';
import { formatDate } from './helpers';

/**
 * «Админы» (2026-11-27, только владелец): добавить по @username или Telegram ID,
 * галочки разделов. Админ только с «Выдачей» видит в админке одну эту панель.
 * Финансы (и возвраты) по умолчанию не отмечены. Права проверяет сервер.
 */
const DEFAULT_SECTIONS: AdminSection[] = ['pickup'];

function Checks({ all, value, onChange, disabled }: { all: AdminsResponse['sections']; value: AdminSection[]; onChange: (v: AdminSection[]) => void; disabled?: boolean }) {
  return (
    <div className="ad-checks">
      {all.map((s) => (
        <label key={s.id} className="ad-check">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.includes(s.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, s.id] : value.filter((x) => x !== s.id))}
          />
          {s.label}
        </label>
      ))}
    </div>
  );
}

export default function AdminsSection() {
  const [data, setData] = useState<AdminsResponse | null>(null);
  const [account, setAccount] = useState('');
  const [name, setName] = useState('');
  const [sections, setSections] = useState<AdminSection[]>(DEFAULT_SECTIONS);
  const [edits, setEdits] = useState<Record<number, AdminSection[]>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getAdmins());
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось загрузить админов' });
    }
  }, []);

  useEffect(() => {
    // Загрузка при открытии раздела — синхронизация с API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      await load();
      return true;
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Не удалось сохранить' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <section className="ad-section">{msg ? <p className="ad-msg ad-msg--error">{msg.text}</p> : <p className="ad-msg">Загружаем…</p>}</section>;
  const label = (s: string) => data.sections.find((x) => x.id === s)?.label ?? s;

  return (
    <section className="ad-section">
      <header className="ad-section__head">
        <h2>Админы</h2>
      </header>
      {msg && <p className={`ad-msg ${msg.ok ? 'ad-msg--ok' : 'ad-msg--error'}`}>{msg.text}</p>}

      <div className="ad-card">
        <h3>Добавить админа</h3>
        <form
          className="ad-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => addAdmin({ account, name: name || undefined, sections }), 'Админ добавлен').then((ok) => {
              if (ok) {
                setAccount('');
                setName('');
                setSections(DEFAULT_SECTIONS);
              }
            });
          }}
        >
          <label>
            Telegram: @username или числовой ID
            <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="@username" required />
          </label>
          <label>
            Имя для журнала (необязательно)
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Айгерим — волонтёр" />
          </label>
          <Checks all={data.sections} value={sections} onChange={setSections} />
          <p className="ad-hint">По @username найдём только того, кто хотя бы раз открывал бот или приложение 5&5. Финансы и возвраты отмечайте, только если они нужны.</p>
          <div className="ad-actions">
            <button type="submit" className="ad-btn ad-btn--primary" disabled={busy || sections.length === 0}>
              Добавить
            </button>
          </div>
        </form>
      </div>

      <div className="ad-card">
        <h3>Владелец</h3>
        {data.owners.map((o) => (
          <p key={o.telegramId}>
            {o.name} · все разделы, админы, журнал
          </p>
        ))}
      </div>

      <div className="ad-card">
        <h3>Админы ({data.admins.length})</h3>
        {data.admins.length === 0 && <p className="ad-hint">Пока никого.</p>}
        {data.admins.map((a) => {
          const value = edits[a.id] ?? a.sections;
          const changed = edits[a.id] !== undefined && JSON.stringify([...value].sort()) !== JSON.stringify([...a.sections].sort());
          return (
            <div key={a.id} className="ad-admin">
              <div>
                <b>{a.name}</b> {a.username ? `@${a.username}` : `id ${a.telegramId}`}
                <span className="ad-hint"> · с {formatDate(a.createdAt)} · {a.sections.map(label).join(', ')}</span>
              </div>
              <Checks all={data.sections} value={value} onChange={(v) => setEdits((m) => ({ ...m, [a.id]: v }))} disabled={busy} />
              <div className="ad-actions">
                {changed && (
                  <button
                    type="button"
                    className="ad-btn ad-btn--primary ad-btn--sm"
                    disabled={busy || value.length === 0}
                    onClick={() => void run(() => updateAdmin(a.id, { sections: value }), 'Права сохранены').then(() => setEdits((m) => { const n = { ...m }; delete n[a.id]; return n; }))}
                  >
                    Сохранить права
                  </button>
                )}
                <button
                  type="button"
                  className="ad-btn ad-btn--sm"
                  disabled={busy}
                  onClick={() => window.confirm(`Удалить админа ${a.name}? Его вход в админку закроется сразу.`) && void run(() => removeAdmin(a.id), 'Админ удалён')}
                >
                  Удалить
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
