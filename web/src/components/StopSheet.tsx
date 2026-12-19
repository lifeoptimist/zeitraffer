import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LineInfo, StopDepartures, StopInfo } from '@dl/shared';
import { api } from '../api';
import { clock, delayLong, modeName } from '../format';
import { useNow } from '../hooks/prefs';
import { haptic } from '../native';
import { type WalkVerdict, distanceM, locationStore, walkSeconds, walkVerdict } from '../location';
import { Delay, EmptyState, Icon, LineBadge, Skeleton } from './common';
import type { GameState, Plan } from '../game/rules';

interface Props {
  stop: StopInfo;
  lines: Map<string, LineInfo>;
  favorites: string[];
  onSelectVehicle(id: string): void;
  game: GameState | null;
  onPlan(p: Plan | null): void;
  /** „Wohin komme ich von hier?“ */
  onReach?(): void;
}

export function StopSheet({
  stop,
  lines,
  favorites,
  onSelectVehicle,
  game,
  onPlan,
  onReach,
}: Props) {
  const fix = useSyncExternalStore(locationStore.subscribe, locationStore.getFix);
  const dist = fix ? distanceM([fix.lon, fix.lat], [stop.lon, stop.lat]) : null;
  // Gehzeit nur sinnvoll, wenn man nicht schon da und nicht zu weit weg ist
  const walk = dist !== null && dist > 40 && dist < 3000 ? walkSeconds(dist) : null;
  const here = game?.phase.kind === 'waiting' && game.phase.at === stop.id ? game.phase : null;
  const isTarget = game?.phase.kind !== 'won' && game?.targetId === stop.id;
  const [data, setData] = useState<StopDepartures | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(1000);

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

  const modes = stop.modes
    .map((m) => modeName(m))
    .join(', ')
    .replace(/, ([^,]*)$/, ' und $1');

  return (
    <div className="stop-sheet">
      <header className="sheet-header">
        <span className="stop-icon" aria-hidden="true">
          H
        </span>
        <div className="sheet-title">
          <h2>{stop.name}</h2>
          <p className="sheet-meta">
            <span>Haltestelle</span>
            <span>{modes}</span>
          </p>
        </div>
      </header>
      <div className="line-row" aria-label="Linien an dieser Haltestelle">
        {stop.lines.map((l) => (
          <LineBadge key={l} line={lines.get(l)} size="sm" />
        ))}
      </div>

      <div className="stop-tools">
        {dist === null ? (
          <button type="button" className="btn btn-sm" onClick={() => locationStore.start()}>
            <Icon name="walk" size={16} />
            Schaffe ich’s?
          </button>
        ) : (
          <span className="walk-info">
            <Icon name="walk" size={16} />
            {dist <= 40
              ? 'Du bist an der Haltestelle'
              : dist >= 3000
                ? `${(dist / 1000).toFixed(1).replace('.', ',')} km entfernt`
                : `${Math.round(dist / 10) * 10} m · ca. ${Math.max(1, Math.round(walk! / 60))} min zu Fuß`}
          </span>
        )}
        {onReach ? (
          <button type="button" className="btn btn-sm" onClick={onReach}>
            <Icon name="reach" size={16} />
            Wohin von hier?
          </button>
        ) : null}
      </div>

      {here ? (
        <p className="game-note">
          {here.plan
            ? 'Du wartest hier. Sobald die Fahrt abfährt, bist du eingestiegen.'
            : 'Du bist hier. Wähle eine Abfahrt und tippe auf „Einsteigen“.'}
        </p>
      ) : isTarget ? (
        <p className="game-note">Das ist dein Ziel.</p>
      ) : null}

      {stale ? (
        <p className="note warn">Abfahrten sind veraltet, die Aktualisierung ist fehlgeschlagen.</p>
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
          <h3 className="section-title">Abfahrten</h3>
          <ul className="dep-list board">
            {data.departures.map((d) => {
              const t = d.predicted ?? d.scheduled;
              const line = lines.get(d.lineId);
              const fav = favorites.includes(d.lineId);
              const secs = Math.round((t - now) / 1000);
              const mins = Math.round(secs / 60);
              const changed = d.predicted !== null && Math.abs(d.predicted - d.scheduled) >= 60_000;
              const label = `${modeName(line?.mode)} ${line?.name ?? ''} nach ${d.headsign}, ${
                d.canceled
                  ? 'fällt aus'
                  : `${clock(t)} Uhr, ${d.realtime ? delayLong(d.delay) : 'ohne Echtzeit'}`
              }${walk !== null && !d.canceled ? `, ${walkText(walkVerdict((t - now) / 1000, walk))}` : ''}${d.alert ? ', Störung gemeldet' : ''}${d.platform ? `, Steig ${d.platform}` : ''}`;
              return (
                <li key={d.vehicleId} className={here ? 'dep-item-game' : undefined}>
                  <button
                    type="button"
                    className={`dep-row ${d.canceled ? 'canceled' : ''}`}
                    onClick={() => {
                      haptic(8);
                      onSelectVehicle(d.vehicleId);
                    }}
                    aria-label={label}
                    disabled={d.canceled}
                  >
                    <LineBadge line={line} />
                    <span className="dep-main">
                      <span className="dep-dest">{d.headsign}</span>
                      <span className="dep-meta">
                        {d.canceled ? (
                          <span className="tag danger">fällt aus</span>
                        ) : (
                          <Delay delay={d.realtime ? d.delay : null} />
                        )}
                        {walk !== null && !d.canceled ? (
                          <WalkTag v={walkVerdict((t - now) / 1000, walk)} />
                        ) : null}
                        {d.alert ? (
                          <span className="tag warn" title="Störung auf dieser Fahrt">
                            Störung
                          </span>
                        ) : null}
                        {d.platform ? <span>Steig {d.platform}</span> : null}
                        {fav ? (
                          <span className="fav-mark" title="Favorit">
                            <Icon name="star-fill" size={13} />
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="dep-time" aria-hidden="true">
                      <span className={`dep-when ${secs <= 5 ? 'now' : ''}`}>
                        {secs <= 5 ? (
                          'jetzt'
                        ) : secs < 90 ? (
                          <>
                            {Math.ceil(secs / 10) * 10}
                            <small>s</small>
                          </>
                        ) : mins < 60 ? (
                          <>
                            {mins}
                            <small>min</small>
                          </>
                        ) : (
                          clock(t)
                        )}
                      </span>
                      <span className="dep-clock">
                        {changed ? <s>{clock(d.scheduled)}</s> : null}
                        <span>{clock(t)}</span>
                      </span>
                    </span>
                  </button>
                  {here && !d.canceled && t > now - 30_000 ? (
                    here.plan?.vehicleId === d.vehicleId ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-game btn-active"
                        aria-pressed="true"
                        onClick={() => onPlan(null)}
                      >
                        Geplant
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-game"
                        onClick={() =>
                          onPlan({
                            vehicleId: d.vehicleId,
                            lineId: d.lineId,
                            headsign: d.headsign,
                            dep: t,
                          })
                        }
                      >
                        Einsteigen
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function walkText(v: WalkVerdict): string {
  return v.kind === 'relaxed'
    ? `los in ${v.leaveInMin} min`
    : v.kind === 'go'
      ? 'jetzt los'
      : v.kind === 'hurry'
        ? 'nur zügig'
        : 'nicht zu schaffen';
}

function WalkTag({ v }: { v: WalkVerdict }) {
  const text = walkText(v);
  return <span className={`walk-tag ${v.kind}`}>{text}</span>;
}
