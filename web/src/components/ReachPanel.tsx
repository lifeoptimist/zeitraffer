import { reachBands } from '../reach/raster';
import { Icon } from './common';

export const REACH_STEPS = [10, 20, 30, 45] as const;

interface Props {
  label: string;
  maxMin: number;
  loading: boolean;
  error: string | null;
  count: number | null;
  onMinutes(m: number): void;
  onClose(): void;
}

/** Bedienfeld für „Wohin komme ich in x Minuten?“ */
export function ReachPanel({ label, maxMin, loading, error, count, onMinutes, onClose }: Props) {
  const [b1, b2, b3] = reachBands(maxMin);
  return (
    <section className="reach-panel" aria-label="Erreichbarkeit">
      <header>
        <div>
          <h2>Wohin in {maxMin} min?</h2>
          <p className="muted">
            ab {label}
            {loading ? ' · rechne …' : count !== null ? ` · ${count} Haltestellen` : ''}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Schließen">
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="segmented" role="radiogroup" aria-label="Fahrzeit">
        {REACH_STEPS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={m === maxMin}
            className={m === maxMin ? 'on' : ''}
            onClick={() => onMinutes(m)}
          >
            {m} min
          </button>
        ))}
      </div>
      {error ? (
        <p className="note warn">{error}</p>
      ) : (
        <div className="reach-legend" aria-hidden="true">
          <span>
            <i className="b1" />
            bis {b1}
          </span>
          <span>
            <i className="b2" />
            bis {b2}
          </span>
          <span>
            <i className="b3" />
            bis {b3} min
          </span>
        </div>
      )}
      <p className="footnote">
        Mit Bahn, Bus und zu Fuß ab jetzt, mit Umsteigen. Die Fläche zeigt, wie weit man von den
        Haltestellen in der übrigen Zeit noch läuft.
      </p>
    </section>
  );
}
