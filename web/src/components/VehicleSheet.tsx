import { useEffect, useState } from 'react';
import type { LineInfo, VehicleDetail } from '@dl/shared';
import { api } from '../api';
import { clock, countdown, delayLong } from '../format';
import { useNow } from '../hooks/prefs';
import { liveStore } from '../live/store';
import { DelayPill, EmptyState, Icon, LineBadge, Skeleton, SourceChip, sourceText } from './common';

interface Props {
  id: string;
  lines: Map<string, LineInfo>;
  follow: boolean;
  onToggleFollow(): void;
  onSelectStop(stopId: string): void;
}

export function VehicleSheet({ id, lines, follow, onToggleFollow, onSelectStop }: Props) {
  const [detail, setDetail] = useState<VehicleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(5000);
  const live = liveStore.vehicles.get(id)?.data;

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    setDetail(null);
    setError(null);
    const load = () =>
      api
        .vehicle(id, ctrl.signal)
        .then((d) => alive && (setDetail(d), setError(null)))
        .catch((e: Error) => alive && e.name !== 'AbortError' && setError(e.message));
    void load();
    const t = window.setInterval(load, 15_000);
    return () => {
      alive = false;
      ctrl.abort();
      window.clearInterval(t);
    };
  }, [id]);

  const line = lines.get(detail?.lineId ?? live?.lineId ?? '');
  const headsign = detail?.headsign ?? live?.headsign ?? '';
  const delay = live?.delay ?? detail?.delay ?? null;
  const source = live?.source ?? detail?.source ?? 'schedule';
  const geometry = live?.geometry ?? detail?.geometry;
  const upcoming = detail?.stops.filter((s) => !s.passed) ?? [];
  const ended = !live && detail && upcoming.length === 0;

  return (
    <div className="vehicle-sheet">
      <header className="sheet-header">
        <LineBadge line={line} size="lg" />
        <div className="sheet-title">
          <h2>
            <span className="visually-hidden">
              {line?.mode === 'bus' ? 'Bus' : 'Straßenbahn'} {line?.name}{' '}
            </span>
            <span className="arrow" aria-hidden="true">
              →
            </span>{' '}
            {headsign || '…'}
          </h2>
          <div className="sheet-sub">
            <DelayPill delay={delay} />
            <SourceChip source={source} />
          </div>
        </div>
      </header>

      <div className="sheet-actions">
        <button
          type="button"
          className={`btn ${follow ? 'btn-active' : ''}`}
          aria-pressed={follow}
          onClick={onToggleFollow}
          disabled={!live}
        >
          <Icon name="follow" size={18} />
          {follow ? 'Folgt' : 'Folgen'}
        </button>
      </div>

      <p className="note">
        {sourceText(source)}
        {delay !== null ? ` Aktuell ${delayLong(delay)}.` : ''}
        {geometry && geometry !== 'exact'
          ? ' Für einen Teil der Strecke fehlt genaue Geometrie – die Linie ist dort vereinfacht.'
          : ''}
      </p>

      {error && !detail ? (
        <EmptyState icon="offline" title="Fahrtdetails nicht verfügbar" text={error} />
      ) : !detail ? (
        <Skeleton lines={5} />
      ) : ended ? (
        <EmptyState
          icon="tram"
          title="Fahrt beendet"
          text={`Das Fahrzeug hat ${headsign} erreicht.`}
        />
      ) : (
        <>
          <h3 className="section-title">Nächste Halte</h3>
          <ol className="stop-list">
            {upcoming.slice(0, 14).map((s, i) => {
              const t = s.predicted ?? s.scheduled;
              const changed = s.predicted !== null && Math.abs(s.predicted - s.scheduled) >= 60_000;
              return (
                <li key={`${s.stopId}-${i}`} className={`stop-row ${s.skipped ? 'skipped' : ''}`}>
                  <span
                    className="stop-line"
                    style={{ background: line?.color }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    className="stop-name link"
                    onClick={() => onSelectStop(s.stopId)}
                  >
                    {s.name}
                    {s.skipped ? <span className="tag">entfällt</span> : null}
                  </button>
                  <span className="stop-time">
                    <span className="time-main">{clock(t)}</span>
                    {changed ? <s className="time-old">{clock(s.scheduled)}</s> : null}
                    <span className="time-rel">{countdown(t, now)}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
