import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  open: boolean;
  label: string;
  onClose(): void;
  children: ReactNode;
  /** Kompakt (halbe Höhe) oder groß */
  size?: 'half' | 'full';
}

/**
 * Bottom Sheet (mobil) bzw. Seitenpanel (Desktop). Zum Schließen nach unten
 * ziehen, Escape drücken oder den Schließen-Knopf nutzen. Fokus wandert beim
 * Öffnen ins Sheet und beim Schließen zurück.
 */
export function BottomSheet({ open, label, onClose, children, size = 'half' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(size === 'full');
  const startY = useRef(0);

  useEffect(() => setExpanded(size === 'full'), [size, open]);

  // Geschlossenes Sheet aus Tab-Reihenfolge und Bedienhilfen nehmen
  useEffect(() => {
    if (ref.current) ref.current.inert = !open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    lastFocus.current = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      lastFocus.current?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);

  const onPointerDown = (e: React.PointerEvent) => {
    startY.current = e.clientY;
    setDrag(0);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    setDrag(e.clientY - startY.current);
  };
  const onPointerUp = () => {
    if (drag === null) return;
    if (drag > 90) {
      if (expanded && size !== 'full') setExpanded(false);
      else onClose();
    } else if (drag < -60) setExpanded(true);
    setDrag(null);
  };

  return (
    <div
      ref={ref}
      className={`sheet ${open ? 'open' : ''} ${expanded ? 'expanded' : ''} ${drag !== null ? 'dragging' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-label={label}
      aria-hidden={!open}
      tabIndex={-1}
      style={drag !== null && drag > 0 ? { transform: `translateY(${drag}px)` } : undefined}
    >
      <div
        className="sheet-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setExpanded((x) => !x)}
        aria-hidden="true"
      >
        <span />
      </div>
      <button
        type="button"
        className="icon-btn sheet-close"
        onClick={onClose}
        aria-label="Schließen"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M6 6l12 12M18 6L6 18"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <div className="sheet-body">{open ? children : null}</div>
    </div>
  );
}
