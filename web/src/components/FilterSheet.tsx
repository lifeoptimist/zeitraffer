import type { LineInfo, LiveStatus, Mode } from '@dl/shared';
import { ago } from '../format';
import { DEFAULT_FILTERS, type Filters } from '../hooks/prefs';
import { Icon } from './common';

interface Props {
  lines: LineInfo[];
  filters: Filters;
  setFilters(f: Filters | ((p: Filters) => Filters)): void;
  favorites: string[];
  toggleFavorite(id: string): void;
  tlms: boolean;
  setTlms(on: boolean): void;
  status: LiveStatus | null;
  now: number;
}

const MODES: { id: Mode; label: string }[] = [
  { id: 'tram', label: 'Straßenbahn' },
  { id: 'bus', label: 'Bus' },
];

export function FilterSheet({
  lines,
  filters,
  setFilters,
  favorites,
  toggleFavorite,
  tlms,
  setTlms,
  status,
  now,
}: Props) {
  const toggleLine = (id: string) =>
    setFilters((f) => ({
      ...f,
      hidden: f.hidden.includes(id) ? f.hidden.filter((x) => x !== id) : [...f.hidden, id],
    }));

  const groups = MODES.map((m) => ({ ...m, lines: lines.filter((l) => l.mode === m.id) }));

  return (
    <div className="filter-sheet">
      <header className="sheet-header">
        <div className="sheet-title">
          <h2>Filter & Ansicht</h2>
        </div>
      </header>

      <fieldset className="field">
        <legend className="section-title">Verkehrsmittel</legend>
        <div className="segmented">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={filters.modes[m.id]}
              className={filters.modes[m.id] ? 'on' : ''}
              onClick={() =>
                setFilters((f) => ({ ...f, modes: { ...f.modes, [m.id]: !f.modes[m.id] } }))
              }
            >
              {m.label}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="switch-row">
        <span>
          <strong>Nur Favoriten zeigen</strong>
          <span className="muted block">
            {favorites.length
              ? `${favorites.length} Linie${favorites.length > 1 ? 'n' : ''} markiert`
              : 'Mit dem Stern Linien merken'}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={filters.onlyFavorites}
          onChange={(e) => setFilters((f) => ({ ...f, onlyFavorites: e.target.checked }))}
        />
      </label>

      {groups.map((g) => (
        <section key={g.id} className="field" aria-label={`Linien ${g.label}`}>
          <h3 className="section-title">{g.label}</h3>
          <ul className="line-grid">
            {g.lines.map((l) => {
              const hidden = filters.hidden.includes(l.id) || !filters.modes[l.mode];
              const fav = favorites.includes(l.id);
              return (
                <li key={l.id} className={`line-chip ${hidden ? 'off' : ''}`}>
                  <button
                    type="button"
                    className="chip-main"
                    aria-pressed={!hidden}
                    aria-label={`Linie ${l.name} ${hidden ? 'einblenden' : 'ausblenden'}`}
                    onClick={() => toggleLine(l.id)}
                    disabled={!filters.modes[l.mode]}
                    style={{ ['--c' as string]: l.color, ['--t' as string]: l.textColor }}
                  >
                    {l.name}
                  </button>
                  <button
                    type="button"
                    className={`chip-fav ${fav ? 'on' : ''}`}
                    aria-pressed={fav}
                    aria-label={`Linie ${l.name} ${fav ? 'aus Favoriten entfernen' : 'als Favorit merken'}`}
                    onClick={() => toggleFavorite(l.id)}
                  >
                    <Icon name={fav ? 'star-fill' : 'star'} size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <div className="row-actions">
        <button type="button" className="btn btn-ghost" onClick={() => setFilters(DEFAULT_FILTERS)}>
          Filter zurücksetzen
        </button>
      </div>

      <section className="field">
        <h3 className="section-title">Datenquellen</h3>
        <label className="switch-row">
          <span>
            <strong>TLMS-Funkdaten (experimentell)</strong>
            <span className="muted block">
              Zusätzliche Straßenbahn-Positionen aus mitgeschnittenen Funktelegrammen
              (Community-Projekt tlm.solutions).
              {tlms && status?.tlms
                ? status.tlms.ok
                  ? ` Verbunden · ${status.tlms.vehicles ?? 0} Fahrzeuge`
                  : ` Nicht verfügbar: ${status.tlms.message ?? 'keine Daten'}`
                : ''}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={tlms}
            onChange={(e) => setTlms(e.target.checked)}
          />
        </label>

        <dl className="legend">
          <div>
            <dt>
              <span className="legend-veh" />
            </dt>
            <dd>Position aus Echtzeit (Fahrplan + aktuelle Verspätung)</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh schedule" />
            </dt>
            <dd>Nur Fahrplan – keine Echtzeit für diese Fahrt (gestrichelt)</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh tlms" />
            </dt>
            <dd>Position von TLMS (Punkt oben rechts)</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh bus" />
            </dt>
            <dd>Busse sind eckig, Straßenbahnen rund</dd>
          </div>
        </dl>

        {status ? (
          <ul className="status-list">
            <li className={status.schedule.ok ? 'ok' : 'bad'}>
              Fahrplan:{' '}
              {status.schedule.ok
                ? `${status.schedule.version ?? 'geladen'}`
                : status.schedule.message}
            </li>
            <li className={status.realtime.ok ? 'ok' : 'bad'}>
              Echtzeit:{' '}
              {status.realtime.ok
                ? `${status.realtime.tripsWithRealtime ?? 0} Fahrten, aktualisiert ${ago(status.realtime.updatedAt, now)}`
                : (status.realtime.message ?? 'nicht verfügbar')}
            </li>
          </ul>
        ) : null}
      </section>
    </div>
  );
}
