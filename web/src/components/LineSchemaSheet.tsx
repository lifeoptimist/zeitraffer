import { useEffect, useState } from 'react';
import type { LineInfo, LineSchema } from '@dl/shared';
import { api } from '../api';
import { delayLong, delayTone, modeName } from '../format';
import { haptic } from '../native';
import { EmptyState, LineBadge, Skeleton } from './common';

interface Props {
  lineId: string;
  line: LineInfo | undefined;
  reducedMotion: boolean;
  onSelectVehicle(id: string): void;
  onSelectStop(id: string): void;
}

const ROW = 44;

/**
 * Linienschema im U-Bahn-Plan-Stil: Stationen des Hauptwegs untereinander,
 * Fahrzeuge als Punkte links (Richtung nach unten) bzw. rechts (nach oben).
 */
export function LineSchemaSheet({
  lineId,
  line,
  reducedMotion,
  onSelectVehicle,
  onSelectStop,
}: Props) {
  const [schema, setSchema] = useState<LineSchema | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    setSchema(null);
    setError(null);
    const load = () =>
      api
        .lineSchema(lineId, ctrl.signal)
        .then((s) => alive && (setSchema(s), setError(null)))
        .catch((e: Error) => alive && e.name !== 'AbortError' && setError(e.message));
    void load();
    const t = window.setInterval(load, 5000);
    return () => {
      alive = false;
      ctrl.abort();
      window.clearInterval(t);
    };
  }, [lineId]);

  const first = schema?.stations[0]?.name ?? '';
  const last = schema?.stations.at(-1)?.name ?? '';

  return (
    <div className="schema-sheet">
      <header className="sheet-header">
        <LineBadge line={line} size="lg" />
        <div className="sheet-title">
          <h2>Linienverlauf</h2>
          <p className="sheet-meta">
            <span>{modeName(line?.mode)}</span>
            {schema ? <span>{schema.vehicles.length} unterwegs</span> : null}
          </p>
        </div>
      </header>

      {error && !schema ? (
        <EmptyState icon="offline" title="Linienverlauf nicht verfügbar" text={error} />
      ) : !schema ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="schema-legend" aria-hidden="true">
            <span>↓ Richtung {last}</span>
            <span>↑ Richtung {first}</span>
          </div>
          <div
            className={`schema ${reducedMotion ? 'still' : ''}`}
            style={{
              ['--lc' as string]: line?.color ?? '#888',
              height: schema.stations.length * ROW,
            }}
          >
            <span className="schema-track" aria-hidden="true" />
            <ol className="schema-stations">
              {schema.stations.map((s, i) => (
                <li key={`${s.id}-${i}`} style={{ height: ROW }}>
                  <span
                    className={`schema-dot ${i === 0 || i === schema.stations.length - 1 ? 'end' : ''}`}
                  />
                  <button
                    type="button"
                    className="link schema-name"
                    onClick={() => onSelectStop(s.id)}
                  >
                    {s.name}
                  </button>
                </li>
              ))}
            </ol>
            {schema.vehicles.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`schema-veh ${v.dir > 0 ? 'down' : 'up'} tone-${delayTone(v.delay)}`}
                style={{ top: v.pos * ROW + ROW / 2 }}
                aria-label={`${modeName(line?.mode)} ${line?.name ?? ''} nach ${v.headsign}, ${delayLong(v.delay)}`}
                onClick={() => {
                  haptic(8);
                  onSelectVehicle(v.id);
                }}
              >
                <span aria-hidden="true">{v.dir > 0 ? '▼' : '▲'}</span>
              </button>
            ))}
          </div>
          <p className="footnote">
            Häufigster Linienweg. Fahrten auf Abzweigen erscheinen, sobald sie diesen Weg erreichen.
          </p>
        </>
      )}
    </div>
  );
}
