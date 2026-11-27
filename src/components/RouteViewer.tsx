'use client';

import { useEffect, useState, type ReactNode } from 'react';
import RouteCarousel from './RouteCarousel';
import type { RouteMapItem } from '../lib/routeMaps';

/**
 * Карта трассы во весь экран (2026-11-27): кнопка «Карта трассы» у любого
 * старта с загруженной картой — в приложении и на сайте. Несколько карт
 * листаются свайпом; увеличить — жестом двумя пальцами (картинку не
 * блокируем). Закрыть — крестик, Esc или касание фона.
 */
export default function RouteViewer({ maps, title, onClose }: { maps: RouteMapItem[]; title: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="route-viewer" role="dialog" aria-modal="true" aria-label={`Карта трассы: ${title}`} onClick={onClose}>
      <div className="route-viewer__head" onClick={(e) => e.stopPropagation()}>
        <span className="route-viewer__title">Карта трассы · {title}</span>
        <button type="button" className="route-viewer__close" aria-label="Закрыть" onClick={onClose}>
          {/* Крестик рисуем, а не символом «×»: в части шрифтов сайта его нет. */}
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <path d="M3 3 L19 19 M19 3 L3 19" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className="route-viewer__body" onClick={(e) => e.stopPropagation()}>
        <RouteCarousel maps={maps} title={title} />
      </div>
    </div>
  );
}

/** Кнопка «Карта трассы» + полноэкранный просмотр. Нет карт — ничего не рисует. */
export function RouteButton({ maps, title, className, children = 'Карта трассы' }: { maps: RouteMapItem[]; title: string; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (maps.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {children}
      </button>
      {open && <RouteViewer maps={maps} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}
