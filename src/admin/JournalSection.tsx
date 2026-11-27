import { useCallback, useEffect, useState } from 'react';
import { getAdmins, getJournal, type JournalEntry } from './api';
import { formatDateTime } from './helpers';

/** «Журнал» (2026-11-27, только владелец): кто, что и когда сделал в админке. */
const ACTION: Record<string, string> = {
  'participant.update': 'Правка участника',
  'participant.create': 'Добавлен участник',
  'registration.status': 'Статус записи',
  'registration.refund': 'Возврат',
  'registration.bib': 'Номер',
  'result.update': 'Результат',
  'result.import': 'Импорт результатов',
  'result.publish': 'Публикация результатов',
  'user.merge': 'Объединение двойников',
  'season.update': 'Сезон',
  'broadcast.send': 'Рассылка отправлена',
  'settings.update': 'Настройки',
  'admin.add': 'Добавлен админ',
  'admin.update': 'Права админа',
  'admin.remove': 'Удалён админ',
  'pickup.issue': 'Выдан пакет',
  'pickup.undo': 'Отменена выдача',
  'api.call': 'Изменение',
};

export default function JournalSection() {
  const [rows, setRows] = useState<JournalEntry[]>([]);
  const [who, setWho] = useState('');
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [more, setMore] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (admin: string, before?: number) => {
    try {
      const page = await getJournal({ admin: admin || undefined, before });
      setRows((prev) => (before ? [...prev, ...page] : page));
      setMore(page.length === 100);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить журнал');
    }
  }, []);

  useEffect(() => {
    getAdmins()
      .then((d) => setPeople([...d.owners.map((o) => ({ id: o.telegramId, name: o.name })), ...d.admins.map((a) => ({ id: a.telegramId, name: a.name }))]))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    // Загрузка при смене фильтра — синхронизация с API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(who);
  }, [who, load]);

  return (
    <section className="ad-section">
      <header className="ad-section__head">
        <h2>Журнал действий</h2>
        <div className="ad-actions">
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Кто">
            <option value="">Все</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      {error && <p className="ad-msg ad-msg--error">{error}</p>}
      <div className="ad-table-wrap">
        <table className="ad-table">
          <thead>
            <tr>
              <th>Когда</th>
              <th>Кто</th>
              <th>Что</th>
              <th>Подробности</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="ad-nowrap">{formatDateTime(r.at)}</td>
                <td>{r.admin.name}</td>
                <td>
                  <b>{ACTION[r.action] ?? r.action}</b>
                  {r.event && <div className="ad-hint">{r.event}</div>}
                </td>
                <td>
                  {r.subject}
                  {Object.entries(r.changes ?? {}).map(([k, [from, to]]) => (
                    <div key={k} className="ad-hint">
                      {k}: {from ?? '—'} → {to ?? '—'}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && rows.length > 0 && (
        <div className="ad-actions">
          <button type="button" className="ad-btn" onClick={() => void load(who, rows[rows.length - 1].id)}>
            Показать ещё
          </button>
        </div>
      )}
    </section>
  );
}
