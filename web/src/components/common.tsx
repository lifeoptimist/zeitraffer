import { useEffect, useRef, useState } from 'react';
import type { LineInfo, PositionSource } from '@dl/shared';
import { type DelayTone, delayLong, delayShort, delayTone, modeName } from '../format';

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
      aria-label={`${modeName(line.mode)} ${line.name}`}
    >
      {line.name}
    </span>
  );
}

/** Verspätung als farbiger Text: „pünktlich“, „+3 min“, „−1 min“ */
export function Delay({
  delay,
  unknown = 'ohne Echtzeit',
}: {
  delay: number | null;
  unknown?: string;
}) {
  const tone: DelayTone = delayTone(delay);
  const short = delayShort(delay);
  // kurze Animation, wenn sich die Verspätung ändert (nicht beim ersten Anzeigen)
  const prev = useRef(short);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (prev.current !== short) {
      prev.current = short;
      setBump((b) => b + 1);
    }
  }, [short]);
  return (
    <span
      key={bump}
      className={`delay tone-${tone} ${bump ? 'delay-changed' : ''}`}
      title={delayLong(delay)}
    >
      <span aria-hidden="true">
        {delay === null ? unknown : short === 'pünktlich' ? short : `${short} min`}
      </span>
      <span className="visually-hidden">{delayLong(delay)}</span>
    </span>
  );
}

const SOURCE = {
  realtime: {
    label: 'Echtzeit',
    text: 'Position berechnet aus Fahrplan und gemeldeter Verspätung.',
  },
  schedule: {
    label: 'Fahrplan',
    text: 'Für diese Fahrt liegen keine Echtzeitdaten vor. Die Position folgt dem Fahrplan.',
  },
  tlms: {
    label: 'TLMS',
    text: 'Position aus empfangenen Funktelegrammen (TLMS, Community-Projekt).',
  },
} as const;

export function SourceLabel({ source, withText }: { source: PositionSource; withText?: boolean }) {
  const s = SOURCE[source];
  return (
    <span className={`source src-${source}`} title={s.text}>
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
  name:
    | 'search'
    | 'filter'
    | 'locate'
    | 'star'
    | 'star-fill'
    | 'follow'
    | 'back'
    | 'info'
    | 'close'
    | 'flag'
    | 'cube'
    | 'compass'
    | 'schema'
    | 'walk'
    | 'reach'
    | 'stamp';
  size?: number;
}) {
  const p = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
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
      {name === 'filter' && (
        <g {...p}>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </g>
      )}
      {name === 'close' && <path {...p} d="M6.5 6.5l11 11M17.5 6.5l-11 11" />}
      {name === 'flag' && <path {...p} d="M6 21V4h11l-2 4 2 4H6" />}
      {name === 'locate' && <path {...p} d="M20 4L4 11l7 2 2 7z" />}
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
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </g>
      )}
      {name === 'compass' && (
        <g>
          <path d="M12 3l3.2 9H8.8z" fill="#D23B2F" />
          <path d="M12 21l-3.2-9h6.4z" fill="currentColor" opacity="0.45" />
        </g>
      )}
      {name === 'walk' && (
        <g {...p}>
          <circle cx="13" cy="4.5" r="1.8" />
          <path d="M10 21l2.2-6.5L15 17v4M9 11.5l3-3.5 3 3 3 1.5M12 8l-1.5 6.5" />
        </g>
      )}
      {name === 'reach' && (
        <g {...p}>
          <circle cx="12" cy="12" r="9" strokeDasharray="2.5 2.5" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" />
        </g>
      )}
      {name === 'stamp' && (
        <g {...p}>
          <rect x="4" y="4" width="16" height="16" rx="3" strokeDasharray="2.2 2" />
          <path d="M8.5 12.5l2.5 2.5 4.5-5" />
        </g>
      )}
      {name === 'cube' && (
        <g {...p}>
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
          <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
        </g>
      )}
      {name === 'schema' && (
        <g {...p}>
          <path d="M3 8h18M3 16h18" />
          <circle cx="7" cy="8" r="1.8" fill="currentColor" />
          <circle cx="15" cy="16" r="1.8" fill="currentColor" />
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
