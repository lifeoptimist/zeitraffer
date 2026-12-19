import { useEffect, useState } from 'react';
import type { LineInfo, VehicleDetail } from '@dl/shared';
import { api } from '../api';
import { ago, clock, countdown, modeName } from '../format';
import { useNow } from '../hooks/prefs';
import { liveStore } from '../live/store';
import { haptic } from '../native';
import { Delay, EmptyState, Icon, LineBadge, Skeleton, SourceLabel, sourceText } from './common';
import type { GameState, Plan } from '../game/rules';

interface Props {
  id: string;
  lines: Map<string, LineInfo>;
  follow: boolean;
  onToggleFollow(): void;
  onSelectStop(stopId: string): void;
  game: GameState | null;
  onPlan(p: Plan | null): void;
  onAlight(stationId: string | null): void;
}

export function VehicleSheet({
  id,
  lines,
  follow,
  onToggleFollow,
  onSelectStop,
  game,
  onPlan,
  onAlight,
}: Props) {
  const [detail, setDetail] = useState<VehicleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(1000);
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
  const rtAge = live?.rtAge ?? detail?.rtAge;
  const alerts = detail?.alerts ?? [];

  const modeLabel = modeName(line?.mode);

  // Spiel
  const phase = game?.phase;
  const riding = phase?.kind === 'riding' && phase.vehicleId === id ? phase : null;
  const waiting = phase?.kind === 'waiting' ? phase : null;
  const boardStop = waiting
    ? upcoming.find((s) => (s.stationId ?? s.stopId) === waiting.at && !s.skipped)
    : undefined;
  const planned = waiting?.plan?.vehicleId === id;
  const targetId = phase && phase.kind !== 'won' ? game?.targetId : undefined;

  return (
    <div className="vehicle-sheet">
      <header className="sheet-header">
        <LineBadge line={line} size="lg" />
        <div className="sheet-title">
          <h2>
            <span className="visually-hidden">
              {modeLabel} {line?.name} nach{' '}
            </span>
            {headsign || '…'}
          </h2>
          <p className="sheet-meta">
            <span>{modeLabel}</span>
            <Delay delay={delay} unknown="nach Fahrplan" />
            <SourceLabel source={source} />
            {rtAge !== undefined && source === 'realtime' ? (
              <span className={`rt-age ${rtAge > 300 ? 'stale' : ''}`}>
                Meldung {ago(now - rtAge * 1000, now)}
              </span>
            ) : null}
          </p>
        </div>
      </header>

      <div className="sheet-actions">
        <button
          type="button"
          className={`btn ${follow ? 'btn-active' : ''}`}
          aria-pressed={follow}
          onClick={() => {
            haptic(10);
            onToggleFollow();
          }}
          disabled={!live}
        >
          <Icon name="follow" size={18} />
          {follow ? 'Folgt' : 'Folgen'}
        </button>
        {waiting && detail && (boardStop || planned) ? (
          <button
            type="button"
            className={`btn btn-game ${planned ? 'btn-active' : ''}`}
            aria-pressed={planned}
            onClick={() =>
              onPlan(
                planned || !boardStop
                  ? null
                  : {
                      vehicleId: id,
                      lineId: detail.lineId,
                      headsign: detail.headsign,
                      dep: boardStop.predicted ?? boardStop.scheduled,
                    },
              )
            }
          >
            {planned ? 'Einstieg geplant' : `An ${boardStop?.name ?? ''} einsteigen`}
          </button>
        ) : null}
      </div>
      {riding ? (
        <p className="game-note">
          Du fährst mit.{' '}
          {riding.alightAt
            ? 'Ausstieg ist gewählt.'
            : 'Wähle unten, wo du aussteigst – am Ziel steigst du automatisch aus.'}
        </p>
      ) : null}

      {alerts.length ? (
        <section className="alerts" aria-label="Hinweise">
          {alerts.map((a, i) => (
            <details key={i} className={`alert ${a.disruption ? 'disruption' : ''}`}>
              <summary>
                <span className="alert-icon" aria-hidden="true">
                  !
                </span>
                {a.header || (a.disruption ? 'Störung' : 'Hinweis')}
              </summary>
              {a.description ? <p>{a.description}</p> : null}
            </details>
          ))}
        </section>
      ) : null}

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
          <ol className="stop-list" style={{ ['--lc' as string]: line?.color }}>
            {upcoming.slice(0, riding ? 60 : 14).map((s, i) => {
              const t = s.predicted ?? s.scheduled;
              const changed = s.predicted !== null && Math.abs(s.predicted - s.scheduled) >= 60_000;
              const station = s.stationId ?? s.stopId;
              const canAlight = riding && !s.skipped;
              const alightHere = riding?.alightAt === station;
              return (
                <li
                  key={`${s.stopId}-${i}`}
                  className={`stop-row ${i === 0 ? 'next' : ''} ${s.skipped ? 'skipped' : ''} ${
                    canAlight ? 'game-row' : ''
                  }`}
                >
                  <span className="stop-line" aria-hidden="true" />
                  <button
                    type="button"
                    className="stop-name link"
                    onClick={() => onSelectStop(s.stationId ?? s.stopId)}
                  >
                    {s.name}
                    {s.skipped ? <span className="tag">entfällt</span> : null}
                    {station === targetId ? <span className="tag game">Ziel</span> : null}
                  </button>
                  <span className="stop-time">
                    <span>
                      {changed ? <s className="time-old">{clock(s.scheduled)}</s> : null}
                      <span className={`time-main ${changed ? delayClass(t - s.scheduled) : ''}`}>
                        {clock(t)}
                      </span>
                    </span>
                    <span className="time-rel">{countdown(t, now)}</span>
                  </span>
                  {canAlight ? (
                    <button
                      type="button"
                      className={`btn btn-sm btn-game ${alightHere ? 'btn-active' : ''}`}
                      aria-pressed={alightHere}
                      aria-label={`In ${s.name} aussteigen`}
                      onClick={() => onAlight(alightHere ? null : station)}
                    >
                      {alightHere ? 'Steige aus' : 'Aussteigen'}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </>
      )}

      <p className="footnote">
        {sourceText(source)}
        {geometry && geometry !== 'exact'
          ? ' Auf einem Teil der Strecke ist der Verlauf vereinfacht dargestellt.'
          : ''}
      </p>
    </div>
  );
}

function delayClass(ms: number): string {
  return ms >= 120_000 ? 'tone-late' : ms <= -60_000 ? 'tone-early' : '';
}
