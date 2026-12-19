import { useEffect, useSyncExternalStore } from 'react';
import type { LineInfo } from '@dl/shared';
import { liveStore } from '../live/store';
import { haptic } from '../native';
import { rideStore } from '../ride/store';
import { modeName } from '../format';
import { Icon, LineBadge } from './common';

/** Banner, solange eine Mitfahrt erkannt ist */
export function RideBanner({
  lines,
  onOpen,
}: {
  lines: Map<string, LineInfo>;
  onOpen(vehicleId: string): void;
}) {
  const { ride } = useSyncExternalStore(rideStore.subscribe, rideStore.get);
  useSyncExternalStore(liveStore.subscribe, liveStore.getState);
  if (!ride) return null;
  const line = lines.get(ride.lineId);
  const next = liveStore.vehicles.get(ride.vehicleId)?.data.nextStop;
  return (
    <div className="ride-banner" role="status">
      <LineBadge line={line} />
      <button type="button" className="ride-main" onClick={() => onOpen(ride.vehicleId)}>
        <strong>Du fährst mit</strong>
        <span>
          {modeName(line?.mode)} nach {ride.headsign}
          {next ? ` · nächster Halt ${next}` : ''}
        </span>
      </button>
      <button
        type="button"
        className="ride-x"
        aria-label="Ich sitze nicht in diesem Fahrzeug"
        title="Nicht in diesem Fahrzeug"
        onClick={() => rideStore.dismiss()}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** kurze Einblendung bei einem neuen Stempel */
export function StampToast({ lines }: { lines: Map<string, LineInfo> }) {
  const { fresh, stamps } = useSyncExternalStore(rideStore.subscribe, rideStore.get);
  useEffect(() => {
    if (!fresh) return;
    haptic(30);
    const t = window.setTimeout(() => rideStore.clearFresh(), 4000);
    return () => window.clearTimeout(t);
  }, [fresh]);
  if (!fresh) return null;
  const line = lines.get(fresh.lineId);
  const n = Object.keys(stamps).length;
  return (
    <div className="stamp-toast" role="status" onClick={() => rideStore.clearFresh()}>
      <span className="stamp-mark" style={{ ['--lc' as string]: line?.color ?? '#888' }}>
        {line?.name ?? '?'}
      </span>
      <span>
        <strong>{fresh.first ? 'Neuer Stempel!' : 'Wieder gestempelt'}</strong>
        <span className="muted block">
          {modeName(line?.mode)} {line?.name} · {n} {n === 1 ? 'Linie' : 'Linien'} im Heft
        </span>
      </span>
    </div>
  );
}

const dateFmt = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
  year: '2-digit',
  timeZone: 'Europe/Berlin',
});

/** Stempelheft: alle Linien, gefahrene gestempelt */
export function StampBook({ lines }: { lines: LineInfo[] }) {
  const { stamps } = useSyncExternalStore(rideStore.subscribe, rideStore.get);
  const groups = (
    [
      ['tram', 'Straßenbahn'],
      ['bus', 'Stadtbus'],
      ['sbahn', 'S-Bahn'],
    ] as const
  ).map(([mode, label]) => ({ mode, label, lines: lines.filter((l) => l.mode === mode) }));
  const total = lines.length;
  const done = lines.filter((l) => stamps[l.id]).length;
  return (
    <div className="stamp-book">
      <header className="sheet-header">
        <div className="sheet-title">
          <h2>Stempelheft</h2>
          <p className="sheet-meta">
            <span>
              {done} von {total} Linien gefahren
            </span>
          </p>
        </div>
      </header>
      <div className="stamp-progress" aria-hidden="true">
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      {done === 0 ? (
        <p className="muted stamp-hint">
          Schalte unter „Ansicht“ die Mitfahrt-Erkennung ein. Wer mindestens anderthalb Minuten und
          500 m mitfährt, bekommt den Stempel der Linie.
        </p>
      ) : null}
      {groups.map((g) => {
        const n = g.lines.filter((l) => stamps[l.id]).length;
        return (
          <section key={g.mode} className="field" aria-label={g.label}>
            <h3 className="section-title">
              {g.label} · {n}/{g.lines.length}
            </h3>
            <ul className="stamp-grid">
              {g.lines.map((l) => {
                const s = stamps[l.id];
                return (
                  <li
                    key={l.id}
                    className={`stamp ${s ? 'got' : ''}`}
                    style={{ ['--lc' as string]: l.color, ['--rot' as string]: `${rot(l.id)}deg` }}
                    aria-label={`${modeName(l.mode)} ${l.name}: ${
                      s ? `gestempelt, ${s.rides}× gefahren` : 'noch nicht gefahren'
                    }`}
                  >
                    <span className="stamp-name">{l.name}</span>
                    <span className="stamp-date">{s ? dateFmt.format(s.first) : '–'}</span>
                    {s && s.rides > 1 ? <span className="stamp-count">{s.rides}×</span> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** leichte, aber feste Schräglage je Stempel */
function rot(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 13) - 6) * 1.2;
}
