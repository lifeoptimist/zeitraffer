import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LineInfo, Meta, ReachResult } from '@dl/shared';
import { ApiError, api } from './api';
import { BottomSheet } from './components/BottomSheet';
import { Icon, LineBadge } from './components/common';
import { FilterSheet } from './components/FilterSheet';
import { LineSchemaSheet } from './components/LineSchemaSheet';
import { SearchBar } from './components/Search';
import { StatusBanner } from './components/StatusBanner';
import { UpdateHint } from './components/UpdateHint';
import { RideBanner, StampBook, StampToast } from './components/RideUi';
import { ReachPanel } from './components/ReachPanel';
import { renderReach } from './reach/raster';
import { StopSheet } from './components/StopSheet';
import { VehicleSheet } from './components/VehicleSheet';
import {
  DEFAULT_FILTERS,
  useDarkMode,
  useFavorites,
  useFilters,
  useNow,
  usePersistent,
  useReducedMotion,
  useWide,
} from './hooks/prefs';
import { liveStore } from './live/store';
import { LOCAL, localEngine } from './local/engine';
import { haptic } from './native';
import { locationStore } from './location';
import { type GameMarkers, type MapHandle, MapView } from './map/MapView';
import { GameHud } from './game/GameHud';
import { gameStore } from './game/store';

type Selection =
  | { kind: 'vehicle'; id: string }
  | { kind: 'stop'; id: string }
  | { kind: 'filter' }
  | { kind: 'schema'; id: string }
  | { kind: 'stamps' }
  | null;

function hideSplash() {
  document.getElementById('splash')?.classList.add('hidden');
}

export function App() {
  const dark = useDarkMode();
  const reducedMotion = useReducedMotion();
  const wide = useWide();
  const now = useNow(5000);
  const live = useSyncExternalStore(liveStore.subscribe, liveStore.getState);
  const gameView = useSyncExternalStore(gameStore.subscribe, gameStore.getState);
  const game = gameView.game;

  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [network, setNetwork] = useState<GeoJSON.FeatureCollection | null>(null);
  const [filters, setFilters] = useFilters();
  const [favorites, toggleFavorite] = useFavorites();
  const [tlms, setTlms] = usePersistent<boolean>('dl.tlms.v1', false);
  const [selection, setSelection] = useState<Selection>(null);
  const [follow, setFollow] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [mapError, setMapError] = useState(false);
  const [camera, setCamera] = useState({ bearing: 0, pitch: 0 });
  // „Wohin komme ich?“
  const [reach, setReach] = useState<{
    origin: [number, number];
    label: string;
    maxMin: number;
    result: ReachResult | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const pitched = camera.pitch >= 10;
  const rotated = Math.abs(camera.bearing) >= 1;
  const mapRef = useRef<MapHandle>(null);

  // Metadaten und Netz laden (mit Wiederholung, solange der Server den Fahrplan noch baut)
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const m = await api.meta();
        if (!alive) return;
        setMeta(m);
        setMetaError(null);
        const n = await api.network().catch(() => null);
        if (alive && n) setNetwork(n);
      } catch (e) {
        if (!alive) return;
        setMetaError(
          e instanceof ApiError && e.status === 503
            ? 'Fahrplan wird vorbereitet …'
            : LOCAL
              ? 'Fahrplandaten nicht erreichbar'
              : 'Server nicht erreichbar',
        );
        hideSplash();
        timer = window.setTimeout(load, 5000);
      }
    };
    void load();
    const fallback = window.setTimeout(hideSplash, 5000);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(fallback);
    };
  }, []);

  useEffect(() => {
    liveStore.connect(tlms);
    return () => liveStore.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => liveStore.setTlms(tlms), [tlms]);
  const [rtInterval, setRtInterval] = usePersistent<number>('dl.rtInterval.v1', 60);
  useEffect(() => localEngine.setRtInterval(rtInterval), [rtInterval]);
  // Handy-Version: echtes Liniennetz, sobald es aus den Daten der Stadt berechnet ist
  useEffect(() => (LOCAL ? localEngine.onNetwork(setNetwork) : undefined), []);

  // Im Hintergrund keine Live-Daten laden (spart Akku und Datenvolumen)
  const tlmsRef = useRef(tlms);
  tlmsRef.current = tlms;
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) liveStore.disconnect();
      else liveStore.resume(tlmsRef.current);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const lineMap = useMemo(
    () => new Map<string, LineInfo>((meta?.lines ?? []).map((l) => [l.id, l])),
    [meta],
  );
  const stopMap = useMemo(() => new Map((meta?.stops ?? []).map((s) => [s.id, s])), [meta]);

  // Spiel: Meldungen als Toast, Haltestellennamen aus den Metadaten
  useEffect(() => {
    gameStore.configure({
      onMessage: setToast,
      name: (id) => stopMap.get(id)?.name ?? id,
    });
  }, [stopMap]);

  const gameMarkers = useMemo<GameMarkers | null>(() => {
    if (!game) return null;
    const t = stopMap.get(game.targetId);
    if (!t) return null;
    const p = game.phase;
    const at = p.kind === 'waiting' ? stopMap.get(p.at) : p.kind === 'won' ? t : undefined;
    return {
      target: [t.lon, t.lat],
      station: at ? [at.lon, at.lat] : null,
      vehicle: p.kind === 'riding' ? p.vehicleId : null,
    };
  }, [game, stopMap]);

  const visibleLines = useMemo(() => {
    const s = new Set<string>();
    for (const l of meta?.lines ?? []) {
      if (highlight) {
        if (l.id === highlight) s.add(l.id);
        continue;
      }
      if (!filters.modes[l.mode]) continue;
      if (filters.hidden.includes(l.id)) continue;
      if (filters.onlyFavorites && favorites.length && !favorites.includes(l.id)) continue;
      s.add(l.id);
    }
    return s;
  }, [meta, filters, favorites, highlight]);

  const filterActive =
    JSON.stringify({ ...filters }) !== JSON.stringify(DEFAULT_FILTERS) &&
    (meta?.lines.length ?? 0) > 0;

  const selectVehicle = useCallback((id: string) => {
    setSelection({ kind: 'vehicle', id });
    setFollow(false);
    const pos = mapRef.current?.vehiclePosition(id);
    if (pos) mapRef.current?.flyTo(pos[0], pos[1], 14.5);
  }, []);

  const selectStop = useCallback(
    (id: string) => {
      // Steig-ID → Station
      const station = stopMap.get(id) ?? meta?.stops.find((s) => s.id === id);
      setSelection({ kind: 'stop', id: station?.id ?? id });
      setFollow(false);
      if (station) mapRef.current?.flyTo(station.lon, station.lat, 15.5);
    },
    [stopMap, meta],
  );

  const startGame = () => {
    const g = gameStore.start(meta?.stops ?? []);
    if (!g) {
      setToast('Keine passende Aufgabe gefunden.');
      return;
    }
    setHighlight(null);
    const a = stopMap.get(g.startId);
    const b = stopMap.get(g.targetId);
    setToast(`Neue Aufgabe: von ${a?.name ?? '?'} nach ${b?.name ?? '?'}`);
    selectStop(g.startId);
  };

  const close = useCallback(() => {
    setSelection(null);
    setFollow(false);
  }, []);

  const fix = useSyncExternalStore(locationStore.subscribe, locationStore.getFix);
  const userPos = useMemo<[number, number] | null>(() => (fix ? [fix.lon, fix.lat] : null), [fix]);
  const flyOnFix = useRef(false);
  useEffect(() => {
    if (fix && flyOnFix.current) {
      flyOnFix.current = false;
      mapRef.current?.flyTo(fix.lon, fix.lat, 15);
    }
  }, [fix]);
  useEffect(
    () =>
      locationStore.onError((code) =>
        setToast(
          code === 'denied'
            ? 'Standortzugriff wurde nicht erlaubt. Du kannst ihn in den Einstellungen freigeben.'
            : code === 'off'
              ? 'Der Standort ist auf dem Gerät ausgeschaltet.'
              : code === 'unsupported'
                ? 'Standort wird von diesem Browser nicht unterstützt.'
                : 'Standort konnte nicht ermittelt werden.',
        ),
      ),
    [],
  );
  const startReach = useCallback((origin: [number, number], label: string) => {
    setSelection(null);
    setReach((r) => ({
      origin,
      label,
      maxMin: r?.maxMin ?? 20,
      result: null,
      loading: true,
      error: null,
    }));
    api
      .reach(origin, 45)
      .then((result) =>
        setReach((r) => (r && r.origin === origin ? { ...r, result, loading: false } : r)),
      )
      .catch((e: Error) =>
        setReach((r) =>
          r && r.origin === origin ? { ...r, loading: false, error: e.message } : r,
        ),
      );
  }, []);
  const reachImage = useMemo(
    () =>
      reach?.result
        ? (() => {
            const img = renderReach(reach.result, reach.maxMin, dark);
            return img ? { ...img, origin: reach.origin } : null;
          })()
        : null,
    [reach?.result, reach?.maxMin, reach?.origin, dark],
  );
  useEffect(() => {
    if (reachImage) mapRef.current?.fitArea(reachImage.coords);
  }, [reachImage]);

  const locate = () => {
    if (userPos) mapRef.current?.flyTo(userPos[0], userPos[1], 15);
    else flyOnFix.current = true;
    locationStore.start();
  };

  // Zurück-Taste der Android-App: erst Sheet schließen, dann Hervorhebung aufheben
  useEffect(() => {
    window.dlHandleBack = () => {
      if (selection) {
        close();
        return true;
      }
      if (highlight) {
        setHighlight(null);
        return true;
      }
      return false;
    };
    return () => {
      window.dlHandleBack = undefined;
    };
  }, [selection, highlight, close]);

  const sheetOpen = selection !== null;
  const selectedStop = selection?.kind === 'stop' ? stopMap.get(selection.id) : undefined;
  const showEmpty =
    meta && live.connection === 'open' && live.status?.schedule.ok && live.vehicleCount === 0;

  return (
    <div className={`app ${sheetOpen ? 'sheet-is-open' : ''} ${wide ? 'wide' : ''}`}>
      <MapView
        ref={mapRef}
        reach={reachImage}
        onCamera={setCamera}
        meta={meta}
        network={network}
        dark={dark}
        reducedMotion={reducedMotion}
        visibleLines={visibleLines}
        highlightLine={highlight}
        selectedVehicle={selection?.kind === 'vehicle' ? selection.id : null}
        selectedStop={selection?.kind === 'stop' ? selection.id : null}
        follow={follow}
        userPos={userPos}
        game={gameMarkers}
        inset={
          sheetOpen && selection?.kind !== 'filter'
            ? wide
              ? { bottom: 0, left: 420 }
              : { bottom: Math.round(window.innerHeight * 0.5), left: 0 }
            : { bottom: 0, left: 0 }
        }
        onSelectVehicle={selectVehicle}
        onSelectStop={selectStop}
        onMapClick={close}
        onUserPan={() => setFollow(false)}
        onMapError={() => {
          setMapError(true);
          hideSplash();
        }}
        onReady={hideSplash}
      />

      <div className="overlay-top">
        <SearchBar
          lines={meta?.lines ?? []}
          stops={meta?.stops ?? []}
          lineMap={lineMap}
          disabled={!meta}
          filterActive={filterActive}
          onOpenFilter={() => setSelection({ kind: 'filter' })}
          onPickLine={(id) => {
            setHighlight(id);
            setSelection(null);
            mapRef.current?.fitLine(id);
          }}
          onPickStop={selectStop}
        />
        {highlight ? (
          <div className="chip-bar">
            <button
              type="button"
              className="hl-chip"
              onClick={() => setHighlight(null)}
              aria-label="Hervorhebung aufheben"
            >
              <LineBadge line={lineMap.get(highlight)} size="sm" />
              Nur diese Linie
              <span aria-hidden="true" className="x">
                <Icon name="close" size={16} />
              </span>
            </button>
            <button
              type="button"
              className="hl-chip"
              onClick={() => setSelection({ kind: 'schema', id: highlight })}
            >
              <Icon name="schema" size={18} />
              Linienverlauf
            </button>
          </div>
        ) : null}
        <UpdateHint />
        <RideBanner
          lines={lineMap}
          onOpen={(id) => {
            selectVehicle(id);
            setFollow(true);
          }}
        />
        <StatusBanner
          connection={live.connection}
          status={live.status}
          lastSnapshot={live.lastSnapshot}
          error={live.error}
          mapError={mapError}
          now={now}
        />
        {game && meta ? (
          <GameHud
            game={game}
            stops={stopMap}
            lines={lineMap}
            best={gameView.best}
            onOpenStop={selectStop}
            onOpenVehicle={selectVehicle}
          />
        ) : null}
        {!meta && metaError ? (
          <div className="banners" role="status">
            <div className="banner info">{metaError}</div>
          </div>
        ) : null}
        {showEmpty ? (
          <div className="banners" role="status">
            <div className="banner info">Gerade ist kein Fahrzeug unterwegs (Betriebspause).</div>
          </div>
        ) : null}
      </div>

      <div className="fab-stack">
        <button
          type="button"
          className={`fab ${reach ? 'on' : ''}`}
          onClick={() => {
            haptic(8);
            if (reach) setReach(null);
            else if (userPos) startReach(userPos, 'deinem Standort');
            else {
              const c = mapRef.current?.center();
              if (c) startReach(c, 'Kartenmitte');
            }
          }}
          aria-label={reach ? 'Erreichbarkeit ausblenden' : 'Wohin komme ich in x Minuten?'}
          aria-pressed={!!reach}
        >
          <Icon name="reach" />
        </button>
        {rotated ? (
          <button
            type="button"
            className="fab"
            onClick={() => {
              haptic(8);
              mapRef.current?.resetNorth();
            }}
            aria-label="Karte nach Norden ausrichten"
          >
            <span className="compass" style={{ transform: `rotate(${-camera.bearing}deg)` }}>
              <Icon name="compass" />
            </span>
          </button>
        ) : null}
        <button
          type="button"
          className={`fab ${pitched ? 'on' : ''}`}
          onClick={() => {
            haptic(8);
            mapRef.current?.togglePitch();
          }}
          aria-label={pitched ? '3D-Ansicht beenden' : '3D-Ansicht'}
          aria-pressed={pitched}
        >
          <Icon name="cube" />
        </button>
        <button
          type="button"
          className={`fab ${userPos ? 'on' : ''}`}
          onClick={locate}
          aria-label="Mein Standort"
        >
          <Icon name="locate" />
        </button>
      </div>

      <div className="live-pill" aria-live="off">
        <span className={`live-dot ${live.connection}`} aria-hidden="true" />
        {live.connection === 'open'
          ? `${live.vehicleCount} unterwegs`
          : live.connection === 'connecting'
            ? 'Verbinde …'
            : 'Offline'}
      </div>

      <BottomSheet open={selection?.kind === 'vehicle'} label="Fahrzeug" onClose={close}>
        {selection?.kind === 'vehicle' ? (
          <VehicleSheet
            id={selection.id}
            lines={lineMap}
            follow={follow}
            onToggleFollow={() => setFollow((f) => !f)}
            onSelectStop={selectStop}
            game={game}
            onPlan={(p) => (p ? gameStore.plan(p) : gameStore.cancelPlan())}
            onAlight={gameStore.alightAt}
          />
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={selection?.kind === 'stop'}
        label={`Haltestelle ${selectedStop?.name ?? ''}`}
        onClose={close}
      >
        {selectedStop ? (
          <StopSheet
            stop={selectedStop}
            lines={lineMap}
            favorites={favorites}
            onSelectVehicle={selectVehicle}
            game={game}
            onPlan={(p) => (p ? gameStore.plan(p) : gameStore.cancelPlan())}
            onReach={() => startReach([selectedStop.lon, selectedStop.lat], selectedStop.name)}
          />
        ) : null}
      </BottomSheet>

      <BottomSheet open={selection?.kind === 'schema'} label="Linienverlauf" onClose={close}>
        {selection?.kind === 'schema' ? (
          <LineSchemaSheet
            lineId={selection.id}
            line={lineMap.get(selection.id)}
            reducedMotion={reducedMotion}
            onSelectVehicle={selectVehicle}
            onSelectStop={selectStop}
          />
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={selection?.kind === 'stamps'}
        label="Stempelheft"
        onClose={close}
        size="full"
      >
        {selection?.kind === 'stamps' ? <StampBook lines={meta?.lines ?? []} /> : null}
      </BottomSheet>

      <StampToast lines={lineMap} />

      {reach && !selection ? (
        <ReachPanel
          label={reach.label}
          maxMin={reach.maxMin}
          loading={reach.loading}
          error={reach.error}
          count={
            reach.result ? reach.result.points.filter((p) => p[2] < reach.maxMin).length : null
          }
          onMinutes={(m) => setReach((r) => (r ? { ...r, maxMin: m } : r))}
          onClose={() => setReach(null)}
        />
      ) : null}

      <BottomSheet open={selection?.kind === 'filter'} label="Filter" onClose={close} size="full">
        <FilterSheet
          lines={meta?.lines ?? []}
          filters={filters}
          setFilters={setFilters}
          favorites={favorites}
          toggleFavorite={toggleFavorite}
          tlms={tlms}
          setTlms={setTlms}
          rtInterval={rtInterval}
          setRtInterval={setRtInterval}
          status={live.status}
          now={now}
          game={game}
          bestGame={gameView.best}
          onStartGame={startGame}
          onOpenStamps={() => setSelection({ kind: 'stamps' })}
          onStopGame={() => {
            gameStore.stop();
            setToast('Spiel beendet.');
          }}
        />
      </BottomSheet>

      {toast ? (
        <div className="toast" role="alert">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
