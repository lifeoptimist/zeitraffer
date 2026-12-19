import { useSyncExternalStore } from 'react';
import type { LineInfo, LiveStatus, Mode } from '@dl/shared';
import { ago, duration } from '../format';
import { DEFAULT_FILTERS, type Filters } from '../hooks/prefs';
import { LOCAL, realtimeSupported } from '../local/engine';
import { nativeApp } from '../native';
import { rideStore } from '../ride/store';
import { Icon, LineBadge } from './common';
import type { GameState } from '../game/rules';

interface Props {
  lines: LineInfo[];
  filters: Filters;
  setFilters(f: Filters | ((p: Filters) => Filters)): void;
  favorites: string[];
  toggleFavorite(id: string): void;
  tlms: boolean;
  setTlms(on: boolean): void;
  rtInterval: number;
  setRtInterval(sec: number): void;
  status: LiveStatus | null;
  now: number;
  game: GameState | null;
  bestGame: number | null;
  onStartGame(): void;
  onStopGame(): void;
  onOpenStamps(): void;
}

const RT_INTERVALS: { sec: number; label: string }[] = [
  { sec: 30, label: '30 s' },
  { sec: 60, label: '1 min' },
  { sec: 120, label: '2 min' },
  { sec: 0, label: 'Aus' },
];

const MODES: { id: Mode; label: string }[] = [
  { id: 'tram', label: 'Straßenbahn' },
  { id: 'bus', label: 'Bus' },
  { id: 'sbahn', label: 'S-Bahn' },
];

export function FilterSheet({
  lines,
  filters,
  setFilters,
  favorites,
  toggleFavorite,
  tlms,
  setTlms,
  rtInterval,
  setRtInterval,
  status,
  now,
  game,
  bestGame,
  onStartGame,
  onStopGame,
  onOpenStamps,
}: Props) {
  const ride = useSyncExternalStore(rideStore.subscribe, rideStore.get);
  const stampCount = Object.keys(ride.stamps).length;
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
          <h2>Ansicht</h2>
        </div>
      </header>

      <section className="field" aria-label="Spiel">
        <h3 className="section-title">Spiel: Umsteige-Rallye</h3>
        <p className="game-rules">
          Du startest an einer zufälligen Haltestelle und musst zu einem Ziel, das keine Linie von
          dort direkt anfährt. Wähle eine echte Abfahrt, steig ein, wenn die Bahn laut Live-Daten
          abfährt, und steig unterwegs um. Die Uhr läuft in Echtzeit.
          {bestGame !== null ? ` Deine Bestzeit: ${duration(bestGame)}.` : ''}
        </p>
        {game ? (
          <div className="field-row">
            <button type="button" className="btn" onClick={onStopGame}>
              Spiel beenden
            </button>
            <button type="button" className="btn btn-ghost" onClick={onStartGame}>
              Neue Aufgabe
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-game" onClick={onStartGame}>
            <Icon name="flag" size={18} />
            Umsteige-Rallye starten
          </button>
        )}
      </section>

      <section className="field" aria-label="Mitfahren und Stempelheft">
        <h3 className="section-title">Mitfahren &amp; Stempelheft</h3>
        <label className="switch-row">
          <span>
            <strong>Mitfahrt erkennen</strong>
            <span className="muted block">
              Erkennt über den Standort, in welcher Bahn oder welchem Bus du sitzt, und sammelt jede
              gefahrene Linie im Stempelheft. Der Standort bleibt auf dem Gerät.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={ride.auto}
            onChange={(e) => rideStore.setAuto(e.target.checked)}
          />
        </label>
        <button type="button" className="btn" onClick={onOpenStamps}>
          <Icon name="stamp" size={18} />
          Stempelheft ({stampCount} {stampCount === 1 ? 'Linie' : 'Linien'})
        </button>
      </section>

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
                  >
                    <LineBadge line={l} />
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
        <h3 className="section-title">Daten</h3>
        {LOCAL ? (
          realtimeSupported() ? (
            <fieldset className="field rt-field">
              <legend className="switch-row-title">
                <strong>Echtzeit abrufen</strong>
                <span className="muted block">
                  Jeder Abruf lädt etwa 5 MB (ganz Deutschland). Im Mobilfunk lieber seltener.
                </span>
              </legend>
              <div className="segmented">
                {RT_INTERVALS.map((o) => (
                  <button
                    key={o.sec}
                    type="button"
                    aria-pressed={rtInterval === o.sec}
                    className={rtInterval === o.sec ? 'on' : ''}
                    onClick={() => setRtInterval(o.sec)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="muted">
              Im Browser zeigt Bimmel die Fahrzeuge nach Fahrplan. Echtzeit gibt es in der
              Android-App oder mit einem eigenen Echtzeit-Proxy (siehe README).
            </p>
          )
        ) : null}
        {
          <label className="switch-row">
            <span>
              <strong>TLMS-Funkdaten</strong>
              <span className="muted block">
                Experimentell. Genauere Straßenbahn-Positionen aus Funktelegrammen des
                Community-Projekts tlm.solutions.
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
        }

        <dl className="legend">
          <div>
            <dt>
              <span className="legend-veh">3</span>
            </dt>
            <dd>Straßenbahn, Position mit Echtzeit</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh bus">62</span>
            </dt>
            <dd>Bus</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh sbahn">S1</span>
            </dt>
            <dd>S-Bahn</dd>
          </div>
          <div>
            <dt>
              <span className="legend-veh schedule">3</span>
            </dt>
            <dd>Schraffiert: keine Echtzeit, Position nach Fahrplan</dd>
          </div>
          {LOCAL ? null : (
            <div>
              <dt>
                <span className="legend-veh tlms">3</span>
              </dt>
              <dd>Grüner Punkt: Position aus TLMS-Funkdaten</dd>
            </div>
          )}
        </dl>

        {status ? (
          <ul className="status-list">
            <li className={status.schedule.ok ? 'ok' : 'bad'}>
              Fahrplan:{' '}
              {status.schedule.ok
                ? `${status.schedule.version ?? 'geladen'}`
                : status.schedule.message}
            </li>
            <li className={status.realtime.ok ? 'ok' : status.realtime.unsupported ? '' : 'bad'}>
              Echtzeit:{' '}
              {status.realtime.ok
                ? `${status.realtime.tripsWithRealtime ?? 0} Fahrten, aktualisiert ${ago(status.realtime.updatedAt, now)}`
                : (status.realtime.message ?? 'nicht verfügbar')}
            </li>
          </ul>
        ) : null}
        {nativeApp?.getServer() ? (
          <div className="switch-row server-row">
            <span>
              <strong>Server</strong>
              <span className="muted block">{nativeApp.getServer()}</span>
            </span>
            <button type="button" className="btn" onClick={() => nativeApp?.changeServer()}>
              Ändern
            </button>
          </div>
        ) : null}
        <p className="about">
          Privates Projekt, nicht von DVB oder VVO. Angaben ohne Gewähr. Fahrplan: DELFI e.V. /
          gtfs.de · Echtzeit: gtfs.de (CC BY-SA 4.0) · Liniennetz: Landeshauptstadt Dresden ·
          S-Bahn-Gleise: © OpenStreetMap-Mitwirkende (ODbL) · Karte: OpenFreeMap, ©
          OpenStreetMap-Mitwirkende
        </p>
      </section>
    </div>
  );
}
