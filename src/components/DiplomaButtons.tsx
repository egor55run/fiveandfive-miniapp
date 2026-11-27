import { useState } from 'react';
import { saveImage } from '../lib/telegram';

/**
 * Диплом финишёра (2026-11-27): PNG для сторис и PDF. Сохраняем через
 * Telegram downloadFile; старый клиент — картинка во весь экран с подсказкой.
 */
export default function DiplomaButtons({ token }: { token: string }) {
  const [view, setView] = useState<string | null>(null);
  const base = `${window.location.origin}/diplom/${token}`;
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div className="pf-diploma" onClick={stop} onKeyDown={(e) => e.stopPropagation()}>
      <span className="pf-diploma__label">Диплом:</span>
      <button type="button" className="pf-diploma__btn" onClick={() => saveImage(`${base}?download=1`, '5and5-diplom.png') || setView(base)}>
        PNG
      </button>
      <button type="button" className="pf-diploma__btn" onClick={() => saveImage(`${base}/pdf?download=1`, '5and5-diplom.pdf') || window.open(`${base}/pdf`, '_blank', 'noopener')}>
        PDF
      </button>
      {view && (
        <div className="ss ss--viewer" role="dialog" aria-label="Диплом финишёра" onClick={() => setView(null)}>
          <button type="button" className="ss-close" aria-label="Закрыть" onClick={() => setView(null)}>
            ×
          </button>
          <img className="ss-viewer__img" src={view} alt="Диплом финишёра" />
          <p className="ss-viewer__hint">Нажмите и удерживайте картинку, чтобы сохранить её или поделиться.</p>
        </div>
      )}
    </div>
  );
}
