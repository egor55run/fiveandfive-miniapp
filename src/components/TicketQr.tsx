import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * QR-код билета (2026-11-27): волонтёр сканирует его в панели «Выдача» и сразу
 * видит участника. В коде — «fiveandfive://ticket/<id записи>»; без входа в
 * админку по нему ничего не узнать.
 */
export default function TicketQr({ registrationId, code, bib }: { registrationId: number; code: string | null; bib: number | null }) {
  const [open, setOpen] = useState(false);
  const [svg, setSvg] = useState<string | null>(null);
  const value = code ?? `fiveandfive://ticket/${registrationId}`;

  useEffect(() => {
    if (!open || svg) return;
    let alive = true;
    QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(''));
    return () => {
      alive = false;
    };
  }, [open, svg, value]);

  return (
    <div className="pf-ticket">
      <button type="button" className="btn-secondary pf-ticket__btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Скрыть билет' : 'Билет для выдачи пакета (QR)'}
      </button>
      {open && (
        <div className="pf-ticket__card">
          {svg ? <div className="pf-ticket__qr" dangerouslySetInnerHTML={{ __html: svg }} /> : <p>Готовим код…</p>}
          {bib !== null && <p className="pf-ticket__bib">Номер {bib}</p>}
          <p className="pf-ticket__hint">Покажите этот код волонтёру при получении стартового пакета. Возьмите документ, удостоверяющий личность.</p>
        </div>
      )}
    </div>
  );
}
