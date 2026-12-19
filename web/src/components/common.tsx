import type { LineInfo, PositionSource } from '@dl/shared';
import { type DelayTone, delayLong, delayShort, delayTone } from '../format';

export function LineBadge({
  line,
  size = 'md',
}: {
  line: LineInfo | undefined;
  size?: 'sm' | 'md' | 'lg';
}) {
  if (!line) return <span className={`line-badge ${size}`}>?</span>;
  return (
    <span
      className={`line-badge ${size} ${line.mode}`}
      style={{ background: line.color, color: line.textColor }}
      aria-label={`${line.mode === 'tram' ? 'Straßenbahn' : 'Bus'} ${line.name}`}
    >
      {line.name}
    </span>
  );
}

export function DelayPill({ delay, compact }: { delay: number | null; compact?: boolean }) {
  const tone: DelayTone = delayTone(delay);
  return (
    <span
      className={`delay-pill tone-${tone}`}
      aria-label={delayLong(delay)}
      title={delayLong(delay)}
    >
      {delay === null ? (compact ? 'Plan' : 'nach Fahrplan') : delayShort(delay)}
    </span>
  );
}

const SOURCE = {
  realtime: {
    label: 'Echtzeit',
    text: 'Position geschätzt aus Fahrplan und aktueller Verspätung (GTFS-RT).',
  },
  schedule: {
    label: 'Fahrplan',
    text: 'Keine Echtzeit für diese Fahrt – Position nur nach Fahrplan.',
  },
  tlms: {
    label: 'TLMS',
    text: 'Position aus mitgeschnittenen Funktelegrammen (TLMS, Community-Projekt).',
  },
} as const;

export function SourceChip({ source, withText }: { source: PositionSource; withText?: boolean }) {
  const s = SOURCE[source];
  return (
    <span className={`source-chip src-${source}`} title={s.text}>
      <span className="source-dot" aria-hidden="true" />
      <span>{s.label}</span>
      {withText ? <span className="visually-hidden">: {s.text}</span> : null}
    </span>
  );
}

export function sourceText(source: PositionSource): string {
  return SOURCE[source].text;
}

export function Skeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="skeleton-list" aria-busy="true" aria-label="Wird geladen">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton-row">
          <span className="sk sk-badge" />
          <span className="sk sk-text" style={{ width: `${55 + ((i * 17) % 35)}%` }} />
          <span className="sk sk-time" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  text,
  icon = 'tram',
}: {
  title: string;
  text?: string;
  icon?: 'tram' | 'search' | 'clock' | 'offline';
}) {
  return (
    <div className="empty">
      <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true" className="empty-icon">
        {icon === 'tram' && (
          <g
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="18" y="14" width="28" height="32" rx="7" />
            <path d="M18 34h28M26 46l-4 7M38 46l4 7M27 8h10M32 8v6" />
            <circle cx="25" cy="40" r="1.5" fill="currentColor" />
            <circle cx="39" cy="40" r="1.5" fill="currentColor" />
          </g>
        )}
        {icon === 'search' && (
          <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <circle cx="28" cy="28" r="14" />
            <path d="M39 39l12 12" />
          </g>
        )}
        {icon === 'clock' && (
          <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <circle cx="32" cy="32" r="20" />
            <path d="M32 20v13l8 5" />
          </g>
        )}
        {icon === 'offline' && (
          <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <path d="M12 26a30 30 0 0 1 40 0M19 34a20 20 0 0 1 26 0M26 42a10 10 0 0 1 12 0" />
            <path d="M12 12l40 40" />
          </g>
        )}
      </svg>
      <p className="empty-title">{title}</p>
      {text ? <p className="empty-text">{text}</p> : null}
    </div>
  );
}

export function Icon({
  name,
  size = 22,
}: {
  name: 'search' | 'filter' | 'locate' | 'star' | 'star-fill' | 'follow' | 'back' | 'info';
  size?: number;
}) {
  const p = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {name === 'search' && (
        <g {...p}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </g>
      )}
      {name === 'filter' && <path {...p} d="M4 6h16M7 12h10M10 18h4" />}
      {name === 'locate' && (
        <g {...p}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </g>
      )}
      {name === 'star' && (
        <path {...p} d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
      )}
      {name === 'star-fill' && (
        <path
          {...p}
          fill="currentColor"
          d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"
        />
      )}
      {name === 'follow' && (
        <g {...p}>
          <path d="M12 2l7 18-7-4-7 4z" />
        </g>
      )}
      {name === 'back' && <path {...p} d="M15 5l-7 7 7 7" />}
      {name === 'info' && (
        <g {...p}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v6M12 7.5v.5" />
        </g>
      )}
    </svg>
  );
}
