import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LineInfo, Meta } from '@dl/shared';
import { liveStore, type AnimatedVehicle } from '../live/store';
import type { ReachImage } from '../reach/raster';
import { ATTRIBUTION, buildStyle } from './style';
import { VehicleOverlay } from './VehicleOverlay';

export interface MapHandle {
  flyTo(lon: number, lat: number, zoom?: number): void;
  fitLine(lineId: string): void;
  vehiclePosition(id: string): [number, number] | null;
  /** Karte neigen (3D-Ansicht) bzw. zurück; liefert den neuen Zustand */
  togglePitch(): boolean;
  /** Karte nach Norden ausrichten und Neigung aufheben */
  resetNorth(): void;
  /** Mittelpunkt der Karte */
  center(): [number, number] | null;
  /** Ausschnitt so wählen, dass das Rechteck sichtbar ist */
  fitArea(coords: [number, number][]): void;
}

export interface GameMarkers {
  target: [number, number];
  station: [number, number] | null;
  vehicle: string | null;
}

interface Props {
  meta: Meta | null;
  network: GeoJSON.FeatureCollection | null;
  dark: boolean;
  reducedMotion: boolean;
  visibleLines: Set<string>;
  highlightLine: string | null;
  selectedVehicle: string | null;
  selectedStop: string | null;
  follow: boolean;
  userPos: [number, number] | null;
  /** „Wohin komme ich?“: Bild und Startpunkt */
  reach?: (ReachImage & { origin: [number, number] }) | null;
  /** Umsteige-Rallye: Ziel und Spielfigur (an Haltestelle oder im Fahrzeug) */
  game: GameMarkers | null;
  /** Vom Sheet verdeckter Bereich, damit Zentrierung im sichtbaren Teil passiert */
  inset: { bottom: number; left: number };
  onSelectVehicle(id: string): void;
  onSelectStop(id: string): void;
  onMapClick(): void;
  onUserPan(): void;
  onMapError(msg: string): void;
  /** Karte gezeichnet (Startbildschirm kann weg) */
  onReady?(): void;
  /** Drehung bzw. Neigung hat sich geändert */
  onCamera?(c: { bearing: number; pitch: number }): void;
}

const CAMERA_KEY = 'dl.camera.v1';
/** Letzter Kartenausschnitt, damit die App dort weitermacht */
function savedCamera(): { center: [number, number]; zoom: number; bearing: number } | null {
  try {
    const c = JSON.parse(localStorage.getItem(CAMERA_KEY) ?? 'null') as {
      lon: number;
      lat: number;
      zoom: number;
      bearing?: number;
    } | null;
    if (!c || !Number.isFinite(c.lon) || !Number.isFinite(c.lat) || !Number.isFinite(c.zoom))
      return null;
    if (c.lon < 13.15 || c.lon > 14.45 || c.lat < 50.75 || c.lat > 51.4) return null;
    return {
      center: [c.lon, c.lat],
      zoom: Math.min(17, Math.max(10, c.zoom)),
      bearing: Number.isFinite(c.bearing) ? c.bearing! : 0,
    };
  } catch {
    return null;
  }
}

const DRESDEN: [number, number] = [13.7373, 51.0504];
/** Ganzes S-Bahn-Netz: Freiberg, Meißen, Kamenz, Schöna */
const BOUNDS: [[number, number], [number, number]] = [
  [13.15, 50.75],
  [14.45, 51.4],
];

function addOverlayLayers(map: MlMap, dark: boolean) {
  if (!map.getSource('network')) {
    map.addSource('network', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }
  if (!map.getSource('stops')) {
    map.addSource('stops', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  }
  const casing = dark ? '#14171C' : '#FFFFFF';
  if (!map.getLayer('network-casing')) {
    map.addLayer({
      id: 'network-casing',
      type: 'line',
      source: 'network',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['-', 0, ['get', 'sort']],
      },
      paint: {
        'line-color': casing,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.8, 13, 3.6, 16, 7],
        'line-opacity': ['case', ['boolean', ['feature-state', 'dim'], false], 0.1, 0.8],
      },
    });
  }
  // Nachtmodus: Linien leuchten leicht
  if (dark && !map.getLayer('network-glow')) {
    map.addLayer({
      id: 'network-glow',
      type: 'line',
      source: 'network',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 13, 6, 16, 12],
        'line-blur': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 8],
        'line-opacity': [
          'case',
          ['boolean', ['feature-state', 'dim'], false],
          0,
          ['==', ['get', 'mode'], 'bus'],
          0.12,
          0.22,
        ],
      },
    });
  }
  if (!map.getLayer('network-line')) {
    map.addLayer({
      id: 'network-line',
      type: 'line',
      source: 'network',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['-', 0, ['get', 'sort']],
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 13, 1.8, 16, 4],
        'line-opacity': [
          'case',
          ['boolean', ['feature-state', 'dim'], false],
          0.12,
          ['==', ['get', 'mode'], 'bus'],
          0.5,
          0.7,
        ],
      },
    });
  }
  if (!map.getLayer('stops-dot')) {
    map.addLayer({
      id: 'stops-dot',
      type: 'circle',
      source: 'stops',
      minzoom: 12.5,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.5, 2, 15, 4.5, 17, 6.5],
        'circle-color': dark ? '#E9EBEE' : '#FFFFFF',
        'circle-stroke-color': dark ? '#4A525C' : '#3A3F45',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12.5, 1, 16, 1.8],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13, 1],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13, 1],
      },
    });
  }
  if (!map.getLayer('stops-selected')) {
    map.addLayer({
      id: 'stops-selected',
      type: 'circle',
      source: 'stops',
      filter: ['==', ['get', 'id'], ''],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 10],
        'circle-color': '#FFA726',
        'circle-stroke-color': dark ? '#14171C' : '#14171C',
        'circle-stroke-width': 2.5,
      },
    });
  }
  if (!map.getLayer('stops-label')) {
    map.addLayer({
      id: 'stops-label',
      type: 'symbol',
      source: 'stops',
      minzoom: 14.5,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 14.5, 10.5, 17, 13],
        'text-offset': [0, 1.1],
        'text-anchor': 'top',
        'text-max-width': 9,
        'text-optional': true,
      },
      paint: {
        'text-color': dark ? '#D5D9DE' : '#2F3439',
        'text-halo-color': dark ? '#14171C' : '#F4F4F1',
        'text-halo-width': 1.6,
      },
    });
  }
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const overlayRef = useRef<VehicleOverlay | null>(null);
  /** Zuletzt angeforderte Kamerafahrt – wird mit neuem Padding wiederholt, statt abzubrechen */
  const lastFly = useRef<{ center: [number, number]; zoom: number; at: number } | null>(null);
  const userMarker = useRef<maplibregl.Marker | null>(null);
  const [styleTick, setStyleTick] = useState(0);
  const propsRef = useRef(props);
  propsRef.current = props;
  const darkRef = useRef(props.dark);

  // Karte einmalig anlegen
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: buildStyle(darkRef.current),
      center: savedCamera()?.center ?? DRESDEN,
      zoom: savedCamera()?.zoom ?? 12.6,
      bearing: savedCamera()?.bearing ?? 0,
      minZoom: 9,
      maxZoom: 18.5,
      maxBounds: BOUNDS,
      attributionControl: false,
      // Drehen: zwei Finger drehen bzw. rechte Maustaste / Strg + Ziehen
      dragRotate: true,
      pitchWithRotate: false,
      maxPitch: 55,
      fadeDuration: 150,
    });
    map.keyboard.enable();
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        // Kartenquelle fest eintragen, damit sie auch ohne geladene Kacheln sichtbar bleibt
        customAttribution: [
          ATTRIBUTION,
          'Fahrplan: <a href="https://gtfs.de" target="_blank" rel="noopener">DELFI e.V. / gtfs.de</a>',
          'Echtzeit: <a href="https://gtfs.de/de/realtime/" target="_blank" rel="noopener">gtfs.de</a> (CC BY-SA 4.0)',
          'Liniennetz: <a href="https://kommisdd.dresden.de/net4/public/ogcapi/" target="_blank" rel="noopener">Landeshauptstadt Dresden</a>',
          'S-Bahn-Gleise: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a> (ODbL)',
        ],
      }),
      'bottom-right',
    );
    map
      .getCanvas()
      .setAttribute('aria-label', 'Karte von Dresden mit Straßenbahn-, Bus- und S-Bahn-Linien');
    mapRef.current = map;

    // Quellenangabe auf kleinen Bildschirmen eingeklappt starten (bleibt per Knopf erreichbar)
    let saveTimer: number | undefined;
    map.on('moveend', () => {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        const c = map.getCenter();
        try {
          localStorage.setItem(
            CAMERA_KEY,
            JSON.stringify({
              lon: c.lng,
              lat: c.lat,
              zoom: Math.round(map.getZoom() * 100) / 100,
              bearing: Math.round(map.getBearing()),
            }),
          );
        } catch {
          /* privat */
        }
      }, 800);
    });
    map.once('idle', () => propsRef.current.onReady?.());
    const reportCamera = () =>
      propsRef.current.onCamera?.({ bearing: map.getBearing(), pitch: map.getPitch() });
    map.on('rotate', reportCamera);
    map.on('pitch', reportCamera);
    map.once('load', reportCamera);
    map.once('load', () => {
      if (window.innerWidth < 900) {
        el.current
          ?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show')
          ?.classList.remove('maplibregl-compact-show');
      }
    });
    map.on('style.load', () => {
      addOverlayLayers(map, darkRef.current);
      setStyleTick((t) => t + 1);
    });
    map.on('error', (e) => {
      const msg = (e.error as Error | undefined)?.message ?? '';
      if (/tiles|Failed to fetch|NetworkError|AJAXError/i.test(msg))
        propsRef.current.onMapError(msg);
    });
    map.on('click', (e) => {
      // Fahrzeuge (WebGL-Marker) haben Vorrang vor Haltestellen
      const vid = overlayRef.current?.hit(e.point);
      if (vid) {
        propsRef.current.onSelectVehicle(vid);
        return;
      }
      const f = map.queryRenderedFeatures(
        [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10],
        ],
        { layers: ['stops-dot'] },
      )[0];
      if (f?.properties?.id) propsRef.current.onSelectStop(String(f.properties.id));
      else propsRef.current.onMapClick();
    });
    map.on('mouseenter', 'stops-dot', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'stops-dot', () => (map.getCanvas().style.cursor = ''));
    map.on('dragstart', () => propsRef.current.onUserPan());

    overlayRef.current = new VehicleOverlay(map, liveStore, {
      lines: new Map(),
      isVisible: () => true,
      onSelect: (id) => propsRef.current.onSelectVehicle(id),
      reducedMotion: propsRef.current.reducedMotion,
      dark: propsRef.current.dark,
    });

    return () => {
      overlayRef.current?.destroy();
      overlayRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Hell/Dunkel wechseln
  useEffect(() => {
    const map = mapRef.current;
    if (!map || darkRef.current === props.dark) return;
    darkRef.current = props.dark;
    map.setStyle(buildStyle(props.dark));
  }, [props.dark]);

  // Daten in die Quellen schreiben (auch nach Stilwechsel)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleTick) return;
    const net = map.getSource('network') as GeoJSONSource | undefined;
    if (net && props.network) {
      net.setData({
        ...props.network,
        features: props.network.features.map((f, i) => ({ ...f, id: i })),
      });
    }
    const stops = map.getSource('stops') as GeoJSONSource | undefined;
    if (stops && props.meta) {
      stops.setData({
        type: 'FeatureCollection',
        features: props.meta.stops.map((s) => ({
          type: 'Feature',
          properties: { id: s.id, name: s.name },
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        })),
      });
    }
  }, [props.network, props.meta, styleTick]);

  // Linien abdunkeln, die gefiltert sind oder nicht hervorgehoben
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleTick || !props.network) return;
    const apply = () => {
      props.network!.features.forEach((f, i) => {
        const line = String(f.properties?.line ?? '');
        const dim = props.highlightLine
          ? line !== props.highlightLine
          : !props.visibleLines.has(line);
        map.setFeatureState({ source: 'network', id: i }, { dim });
      });
    };
    if (map.isSourceLoaded('network')) apply();
    else map.once('idle', apply);
  }, [props.visibleLines, props.highlightLine, props.network, styleTick]);

  // Overlay aktualisieren
  useEffect(() => {
    const lines = new Map<string, LineInfo>((props.meta?.lines ?? []).map((l) => [l.id, l]));
    overlayRef.current?.update({
      lines,
      isVisible: (v: AnimatedVehicle) => props.visibleLines.has(v.data.lineId),
      reducedMotion: props.reducedMotion,
      dark: props.dark,
    });
  }, [props.meta, props.visibleLines, props.reducedMotion, props.dark]);

  useEffect(() => {
    overlayRef.current?.setSelected(props.selectedVehicle);
    overlayRef.current?.setFollow(props.follow ? props.selectedVehicle : null);
  }, [props.selectedVehicle, props.follow]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleTick || !map.getLayer('stops-selected')) return;
    map.setFilter('stops-selected', ['==', ['get', 'id'], props.selectedStop ?? '']);
  }, [props.selectedStop, styleTick]);

  // Verdeckten Bereich als Kartenpadding setzen
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const padding = { top: 72, bottom: props.inset.bottom, left: props.inset.left, right: 0 };
    const fly = lastFly.current && Date.now() - lastFly.current.at < 600 ? lastFly.current : null;
    if (propsRef.current.reducedMotion) {
      map.setPadding(padding);
      if (fly) map.jumpTo({ center: fly.center, zoom: fly.zoom });
    } else if (fly) {
      map.flyTo({ center: fly.center, zoom: fly.zoom, padding, duration: 900, essential: false });
    } else {
      map.easeTo({ padding, duration: 300 });
    }
  }, [props.inset.bottom, props.inset.left]);

  // „Wohin komme ich?“: Rasterbild unter den Linien, Startpunkt als Marker
  const reachMarker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    // styleTick > 0: Stil ist geladen (isStyleLoaded() ist auch beim Kachelnachladen false)
    if (!map || styleTick === 0) return;
    const r = props.reach;
    const src = map.getSource('reach') as maplibregl.ImageSource | undefined;
    if (!r) {
      if (map.getLayer('reach')) map.removeLayer('reach');
      if (src) map.removeSource('reach');
      reachMarker.current?.remove();
      reachMarker.current = null;
      return;
    }
    if (src) src.updateImage({ url: r.url, coordinates: r.coords });
    else {
      map.addSource('reach', { type: 'image', url: r.url, coordinates: r.coords });
      map.addLayer(
        {
          id: 'reach',
          type: 'raster',
          source: 'reach',
          paint: {
            'raster-opacity': 0.9,
            'raster-resampling': 'linear',
            'raster-fade-duration': 0,
          },
        },
        map.getLayer('network-glow') ? 'network-glow' : 'network-line',
      );
    }
    if (!reachMarker.current) {
      const el = document.createElement('div');
      el.className = 'reach-origin';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Startpunkt');
      reachMarker.current = new maplibregl.Marker({ element: el }).setLngLat(r.origin).addTo(map);
    } else reachMarker.current.setLngLat(r.origin);
  }, [props.reach, styleTick]);

  // Standortpunkt
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!props.userPos) {
      userMarker.current?.remove();
      userMarker.current = null;
      return;
    }
    if (!userMarker.current) {
      const dot = document.createElement('div');
      dot.className = 'user-dot';
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', 'Dein Standort');
      userMarker.current = new maplibregl.Marker({ element: dot })
        .setLngLat(props.userPos)
        .addTo(map);
    } else {
      userMarker.current.setLngLat(props.userPos);
    }
  }, [props.userPos]);

  // Spiel: Ziel-Fahne und Spielfigur
  const targetMarker = useRef<maplibregl.Marker | null>(null);
  const playerMarker = useRef<maplibregl.Marker | null>(null);
  const gTarget = props.game?.target.join(',') ?? '';
  const gStation = props.game?.station?.join(',') ?? '';
  const gVehicle = props.game?.vehicle ?? '';
  useEffect(() => {
    const map = mapRef.current;
    targetMarker.current?.remove();
    targetMarker.current = null;
    playerMarker.current?.remove();
    playerMarker.current = null;
    const game = propsRef.current.game;
    if (!map || !game) return;
    const flag = document.createElement('div');
    flag.className = 'game-flag';
    flag.setAttribute('role', 'img');
    flag.setAttribute('aria-label', 'Ziel');
    flag.innerHTML =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 21V4h11l-1.5 3.5L16 11H7v10z" fill="currentColor"/></svg>';
    targetMarker.current = new maplibregl.Marker({ element: flag, anchor: 'bottom' })
      .setLngLat(game.target)
      .addTo(map);
    const start =
      game.station ?? (game.vehicle ? overlayRef.current?.positionOf(game.vehicle) : null);
    if (!start) return;
    const me = document.createElement('div');
    me.className = `game-me ${game.vehicle ? 'riding' : ''}`;
    me.setAttribute('role', 'img');
    me.setAttribute('aria-label', 'Du');
    playerMarker.current = new maplibregl.Marker({ element: me }).setLngLat(start).addTo(map);
    if (!game.vehicle) return;
    const vid = game.vehicle;
    const t = window.setInterval(() => {
      const p = overlayRef.current?.positionOf(vid);
      if (p) playerMarker.current?.setLngLat(p);
    }, 250);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gTarget, gStation, gVehicle, styleTick > 0]);

  useImperativeHandle(
    ref,
    () => ({
      flyTo(lon, lat, zoom) {
        const map = mapRef.current;
        if (!map) return;
        const z = Math.max(map.getZoom(), zoom ?? 15);
        lastFly.current = { center: [lon, lat], zoom: z, at: Date.now() };
        if (propsRef.current.reducedMotion) map.jumpTo({ center: [lon, lat], zoom: z });
        else map.flyTo({ center: [lon, lat], zoom: z, duration: 900, essential: false });
      },
      fitLine(lineId) {
        const map = mapRef.current;
        const net = propsRef.current.network;
        if (!map || !net) return;
        const b = new maplibregl.LngLatBounds();
        for (const f of net.features) {
          if (f.properties?.line !== lineId || f.geometry.type !== 'LineString') continue;
          for (const c of f.geometry.coordinates) b.extend(c as [number, number]);
        }
        if (b.isEmpty()) return;
        map.fitBounds(b, {
          padding: { top: 110, bottom: 220, left: 40, right: 40 },
          duration: propsRef.current.reducedMotion ? 0 : 900,
          maxZoom: 15,
        });
      },
      vehiclePosition(id) {
        return overlayRef.current?.positionOf(id) ?? null;
      },
      togglePitch() {
        const map = mapRef.current;
        if (!map) return false;
        const on = map.getPitch() < 10;
        map.easeTo({
          pitch: on ? 50 : 0,
          zoom: on ? Math.max(map.getZoom(), 16.2) : map.getZoom(),
          duration: propsRef.current.reducedMotion ? 0 : 700,
        });
        return on;
      },
      center() {
        const c = mapRef.current?.getCenter();
        return c ? [c.lng, c.lat] : null;
      },
      fitArea(coords) {
        const map = mapRef.current;
        if (!map || !coords.length) return;
        const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
        for (const c of coords) b.extend(c);
        map.fitBounds(b, {
          padding: { top: 90, bottom: 260, left: 30, right: 30 },
          maxZoom: 14,
          duration: propsRef.current.reducedMotion ? 0 : 700,
        });
      },
      resetNorth() {
        mapRef.current?.easeTo({
          bearing: 0,
          pitch: 0,
          duration: propsRef.current.reducedMotion ? 0 : 500,
        });
      },
    }),
    [],
  );

  return <div ref={el} className="map" />;
});
