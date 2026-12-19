import { useEffect, useState } from 'react';
import type { LineInfo, StopDepartures, StopInfo } from '@dl/shared';
import { api } from '../api';
import { clock, countdown, delayLong } from '../format';
import { useNow } from '../hooks/prefs';
import { DelayPill, EmptyState, LineBadge, Skeleton } from './common';

interface Props {
  stop: StopInfo;
  lines: Map<string, LineInfo>;
  favorites: string[];
  onSelectVehicle(id: string): void;
}

export function StopSheet({ stop, lines, favorites, onSelectVehicle }: Props) {
  const [data, setData] = useState<StopDepartures | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(10_000);

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    setData(null);
    setError(null);
    const load = () =>
      api
        .departures(stop.id, ctrl.signal)
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e: Error) => alive && e.name !== 'AbortError' && setError(e.message));
    void load();
    const t = window.setInterval(load, 20_000);
    return () => {
      alive = false;
      ctrl.abort();
      window.clearInterval(t);
    };
  }, [stop.id]);

  const stale = data && now - data.generatedAt > 90_000;

  return (
    <div className="stop-sheet">
      <header className="sheet-header">
        <span className="stop-icon" aria-hidden="true">
          H
        </span>
        <div className="sheet-title">
          <h2>{stop.name}</h2>
          <div className="line-row" aria-label="Linien an dieser Haltestelle">
            {stop.lines.map((l) => (
              <LineBadge key={l} line={lines.get(l)} size="sm" />
            ))}
          </div>
        </div>
      </header>

      {stale ? (
        <p className="note warn">Abfahrten sind veraltet – Aktualisierung fehlgeschlagen.</p>
      ) : null}

      {error && !data ? (
        <EmptyState icon="offline" title="Abfahrten nicht verfügbar" text={error} />
      ) : !data ? (
        <Skeleton lines={6} />
      ) : data.departures.length === 0 ? (
        <EmptyState
          icon="clock"
          title="Keine Abfahrten"
          text="In den nächsten 90 Minuten fährt hier nichts ab."
        />
      ) : (
        <>
          <h3 className="section-title">Nächste Abfahrten</h3>
          <ul className="dep-list">
            {data.departures.map((d) => {
              const t = d.predicted ?? d.scheduled;
              const line = lines.get(d.lineId);
              const fav = favorites.includes(d.lineId);
              const label = `${line?.mode === 'bus' ? 'Bus' : 'Straßenbahn'} ${line?.name ?? ''} nach ${d.headsign}, ${
                d.canceled
                  ? 'fällt aus'
                  : `${clock(t)} Uhr, ${d.realtime ? delayLong(d.delay) : 'ohne Echtzeit'}`
              }${d.platform ? `, Steig ${d.platform}` : ''}`;
              return (
                <li key={d.vehicleId}>
                  <button
                    type="button"
                    className={`dep-row ${d.canceled ? 'canceled' : ''} ${fav ? 'fav' : ''}`}
                    onClick={() => onSelectVehicle(d.vehicleId)}
                    aria-label={label}
                    disabled={d.canceled}
                  >
                    <LineBadge line={line} />
                    <span className="dep-main">
                      <span className="dep-dest">{d.headsign}</span>
                      <span className="dep-meta">
                        {d.platform ? <span>Steig {d.platform}</span> : null}
                        {d.canceled ? (
                          <span className="tag danger">fällt aus</span>
                        ) : d.realtime ? (
                          <DelayPill delay={d.delay} compact />
                        ) : (
                          <span className="muted">ohne Echtzeit</span>
                        )}
                      </span>
                    </span>
                    <span className="dep-time">
                      <span className="time-rel big">{d.canceled ? '—' : countdown(t, now)}</span>
                      <span className="time-main">
                        {d.predicted !== null && Math.abs(d.predicted - d.scheduled) >= 60_000 ? (
                          <>
                            <s className="time-old">{clock(d.scheduled)}</s> {clock(t)}
                          </>
                        ) : (
                          clock(t)
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
