/**
 * Fahrplanmodell ohne Abhängigkeit von Node oder SQLite: Typen, Aufbau aus
 * Einzelteilen und ein kompaktes JSON-Format für den statischen Export.
 * Läuft auf dem Server und im Browser (Web Worker) mit demselben Code.
 */
import type { GeometryQuality, LineInfo, StopInfo } from '@dl/shared';
import { type LonLat, Polyline, toXY } from '../geo/geo.js';
import { type CalendarRow, ServiceCalendar } from './calendar.js';
import { simplifyWithStops } from '../geo/simplify.js';
import {
  DEFAULT_DWELL,
  type EffectiveTimes,
  MOTION,
  type Motion,
  applyDwell,
  smoothTimes,
} from './trip.js';

export interface Pattern {
  id: number;
  routeId: string;
  stopIds: string[];
  line: Polyline;
  coords: LonLat[];
  stopDist: Float64Array;
  segExact: Uint8Array;
  quality: GeometryQuality;
}

export interface Trip {
  id: string;
  routeId: string;
  serviceId: string;
  pattern: Pattern;
  headsign: string;
  seqs: Int32Array;
  /** Fahrplanzeiten (s) */
  arr: Int32Array;
  dep: Int32Array;
  pickup: Uint8Array;
  dropoff: Uint8Array;
  /** geglättete Zeiten mit Mindesthaltezeiten */
  eff: EffectiveTimes;
  /** Anfahr-/Bremsverhalten des Verkehrsmittels */
  motion: Motion;
  start: number;
  end: number;
}

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  parent: string | null;
  /** Steig laut Haltestellenkataster der Stadt, falls zuordenbar */
  platform: string | null;
}

export interface Model {
  version: string | null;
  importedAt: number;
  validFrom: number;
  validUntil: number;
  routes: Map<string, LineInfo>;
  stops: Map<string, Stop>;
  trips: Map<string, Trip>;
  tripList: Trip[];
  calendar: ServiceCalendar;
  /** Station (parent oder Steig) → Liste [Fahrt, Index des Halts] */
  stationCalls: Map<string, { trip: Trip; index: number }[]>;
  stations: StopInfo[];
  /** größte GTFS-Zeit, bestimmt wie viele Vortage geprüft werden müssen */
  maxTime: number;
  /** false: Verläufe/Steige aus dem Liniennetz der Stadt fehlen (öffentlicher Export) */
  cityData?: boolean;
}

/** Station eines Steigs (Elternhaltestelle, falls vorhanden) */
export function stationOf(model: Pick<Model, 'stops'>, stopId: string): string {
  return model.stops.get(stopId)?.parent ?? stopId;
}

// ---------------------------------------------------------------- Aufbau

export interface PatternPart {
  id: number;
  routeId: string;
  stopIds: string[];
  coords: LonLat[];
  stopDist: ArrayLike<number>;
  segExact: ArrayLike<number>;
  quality: GeometryQuality;
}

export interface TripPart {
  id: string;
  routeId: string;
  serviceId: string;
  patternId: number;
  headsign: string;
  seqs: ArrayLike<number>;
  arr: ArrayLike<number>;
  dep: ArrayLike<number>;
  pickup: ArrayLike<number>;
  dropoff: ArrayLike<number>;
}

export interface ModelParts {
  version: string | null;
  importedAt: number;
  validFrom: number;
  validUntil: number;
  routes: LineInfo[];
  stops: Stop[];
  calendar: Map<string, CalendarRow>;
  exceptions: Map<string, Map<number, number>>;
  patterns: PatternPart[];
  trips: TripPart[];
}

/** Baut das Laufzeitmodell (Polylinien, geglättete Zeiten, Stationen). */
export function assembleModel(p: ModelParts): Model {
  const routes = new Map<string, LineInfo>();
  for (const r of [...p.routes].sort((a, b) => a.sort - b.sort)) routes.set(r.id, r);
  const stops = new Map<string, Stop>();
  for (const s of p.stops) stops.set(s.id, s);

  const patterns = new Map<number, Pattern>();
  for (const r of p.patterns) {
    patterns.set(r.id, {
      id: r.id,
      routeId: r.routeId,
      stopIds: r.stopIds,
      coords: r.coords,
      line: new Polyline(r.coords.map(toXY)),
      stopDist: Float64Array.from(r.stopDist),
      segExact: Uint8Array.from(r.segExact),
      quality: r.quality,
    });
  }

  const trips = new Map<string, Trip>();
  let maxTime = 0;
  for (const r of p.trips) {
    const pattern = patterns.get(r.patternId);
    const route = routes.get(r.routeId);
    if (!pattern || !route || r.arr.length !== pattern.stopIds.length) continue;
    const arr = Int32Array.from(r.arr);
    const dep = Int32Array.from(r.dep);
    const eff = applyDwell(
      smoothTimes({ arr, dep, dist: pattern.stopDist }),
      DEFAULT_DWELL[route.mode],
    );
    const trip: Trip = {
      id: r.id,
      routeId: route.id,
      serviceId: r.serviceId,
      pattern,
      headsign: r.headsign,
      seqs: Int32Array.from(r.seqs),
      arr,
      dep,
      pickup: Uint8Array.from(r.pickup),
      dropoff: Uint8Array.from(r.dropoff),
      eff,
      motion: MOTION[route.mode],
      start: Math.min(arr[0]!, dep[0]!),
      end: Math.max(arr[arr.length - 1]!, dep[dep.length - 1]!),
    };
    maxTime = Math.max(maxTime, trip.end);
    trips.set(r.id, trip);
  }

  // Stationen und Halte je Station
  const stationCalls = new Map<string, { trip: Trip; index: number }[]>();
  const stationLines = new Map<string, Set<string>>();
  for (const trip of trips.values()) {
    trip.pattern.stopIds.forEach((sid, index) => {
      const st = stops.get(sid)?.parent ?? sid;
      let l = stationCalls.get(st);
      if (!l) stationCalls.set(st, (l = []));
      l.push({ trip, index });
      let ls = stationLines.get(st);
      if (!ls) stationLines.set(st, (ls = new Set()));
      ls.add(trip.routeId);
    });
  }
  const platformsOf = new Map<string, Stop[]>();
  for (const s of stops.values()) {
    if (!s.parent) continue;
    let l = platformsOf.get(s.parent);
    if (!l) platformsOf.set(s.parent, (l = []));
    l.push(s);
  }
  const stations: StopInfo[] = [];
  for (const [id, lineSet] of stationLines) {
    const s = stops.get(id);
    if (!s) continue;
    // Koordinate: Mittel der Steige, falls die Station selbst keine sinnvolle hat
    let lat = s.lat;
    let lon = s.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
      const plats = platformsOf.get(id) ?? [];
      lat = plats.reduce((a, q) => a + q.lat, 0) / plats.length;
      lon = plats.reduce((a, q) => a + q.lon, 0) / plats.length;
    }
    const lines = [...lineSet].sort(
      (a, b) => (routes.get(a)?.sort ?? 0) - (routes.get(b)?.sort ?? 0),
    );
    const modes = [...new Set(lines.map((l) => routes.get(l)!.mode))];
    stations.push({ id, name: s.name, lat, lon, lines, modes });
  }
  stations.sort((a, b) => a.name.localeCompare(b.name, 'de'));

  return {
    version: p.version,
    importedAt: p.importedAt,
    validFrom: p.validFrom,
    validUntil: p.validUntil,
    routes,
    stops,
    trips,
    tripList: [...trips.values()],
    calendar: new ServiceCalendar(p.calendar, p.exceptions),
    stationCalls,
    stations,
    maxTime,
  };
}

// ------------------------------------------------------- kompaktes Format

/**
 * Kompaktes JSON-Format. Koordinaten als ganzzahlige Deltas (1e-5 Grad),
 * Haltabstände in Dezimetern, Zeiten als Deltas in Sekunden:
 * [arr0, dep0-arr0, arr1-dep0, dep1-arr1, …].
 */
export interface RawModel {
  format: 1;
  version: string | null;
  importedAt: number;
  validFrom: number;
  validUntil: number;
  routes: LineInfo[];
  /** [id, name, lat, lon, parent, platform] */
  stops: [string, string, number, number, string | null, string | null][];
  /** [serviceId, days, start, end] */
  calendar: [string, string, number, number][];
  /** [serviceId, date, type] */
  exceptions: [string, number, number][];
  /** [id, routeId, stopIds, coordDeltas, stopDistDm, segExact "1101…", quality] */
  patterns: [number, string, string[], number[], number[], string, GeometryQuality][];
  /** [id, serviceId, patternId, headsign, times, extras?] */
  trips: [string, string, number, string, number[], RawTripExtras?][];
  /** false: ohne Daten aus dem Liniennetz der Stadt (Handy lädt sie nach) */
  cityData?: boolean;
}

interface RawTripExtras {
  /** abweichende route_id */
  r?: string;
  /** erste stop_sequence, falls fortlaufend; sonst alle */
  s?: number | number[];
  p?: number[];
  d?: number[];
}

const round5 = (v: number) => Math.round(v * 1e5);

export function toRaw(m: Model): RawModel {
  const patterns = new Map<number, Pattern>();
  for (const t of m.tripList) patterns.set(t.pattern.id, t.pattern);
  const exceptions: [string, number, number][] = [];
  for (const [sid, map] of m.calendar.exceptionRows())
    for (const [date, type] of map) exceptions.push([sid, date, type]);

  return {
    format: 1,
    cityData: m.cityData,
    version: m.version,
    importedAt: m.importedAt,
    validFrom: m.validFrom,
    validUntil: m.validUntil,
    routes: [...m.routes.values()],
    stops: [...m.stops.values()].map((s) => [
      s.id,
      s.name,
      Math.round(s.lat * 1e6) / 1e6,
      Math.round(s.lon * 1e6) / 1e6,
      s.parent,
      s.platform,
    ]),
    calendar: [...m.calendar.rows()].map(([sid, c]) => [sid, c.days, c.start, c.end]),
    exceptions,
    patterns: [...patterns.values()].map((p) => {
      // Verlauf vereinfachen (≤ 1 m Abweichung), Halte bleiben exakt
      const simple = simplifyWithStops(p.coords, p.stopDist, 1.0);
      const deltas: number[] = [];
      let px = 0;
      let py = 0;
      for (const [lon, lat] of simple.coords) {
        const x = round5(lon);
        const y = round5(lat);
        deltas.push(x - px, y - py);
        px = x;
        py = y;
      }
      return [
        p.id,
        p.routeId,
        p.stopIds,
        deltas,
        simple.stopDist.map((d) => Math.round(d * 10)),
        Array.from(p.segExact).join(''),
        p.quality,
      ];
    }),
    trips: m.tripList.map((t) => {
      const times: number[] = [];
      let prev = 0;
      for (let i = 0; i < t.arr.length; i++) {
        times.push(t.arr[i]! - prev, t.dep[i]! - t.arr[i]!);
        prev = t.dep[i]!;
      }
      const ex: RawTripExtras = {};
      if (t.routeId !== t.pattern.routeId) ex.r = t.routeId;
      const s0 = t.seqs[0] ?? 0;
      const consecutive = Array.from(t.seqs).every((s, i) => s === s0 + i);
      if (!consecutive) ex.s = Array.from(t.seqs);
      else if (s0 !== 0) ex.s = s0;
      if (t.pickup.some((v) => v !== 0)) ex.p = Array.from(t.pickup);
      if (t.dropoff.some((v) => v !== 0)) ex.d = Array.from(t.dropoff);
      const row: RawModel['trips'][number] = [t.id, t.serviceId, t.pattern.id, t.headsign, times];
      if (Object.keys(ex).length) row.push(ex);
      return row;
    }),
  };
}

export function fromRaw(raw: RawModel): Model {
  if (raw.format !== 1) throw new Error(`Unbekanntes Datenformat ${String(raw.format)}`);
  const calendar = new Map<string, CalendarRow>();
  for (const [sid, days, start, end] of raw.calendar) calendar.set(sid, { days, start, end });
  const exceptions = new Map<string, Map<number, number>>();
  for (const [sid, date, type] of raw.exceptions) {
    let m = exceptions.get(sid);
    if (!m) exceptions.set(sid, (m = new Map()));
    m.set(date, type);
  }
  const patternRoute = new Map<number, string>();
  const patterns: PatternPart[] = raw.patterns.map(
    ([id, routeId, stopIds, deltas, distDm, seg, quality]) => {
      patternRoute.set(id, routeId);
      const coords: LonLat[] = [];
      let x = 0;
      let y = 0;
      for (let i = 0; i + 1 < deltas.length; i += 2) {
        x += deltas[i]!;
        y += deltas[i + 1]!;
        coords.push([x / 1e5, y / 1e5]);
      }
      return {
        id,
        routeId,
        stopIds,
        coords,
        stopDist: distDm.map((d) => d / 10),
        segExact: Array.from(seg, (c) => (c === '1' ? 1 : 0)),
        quality,
      };
    },
  );
  const trips: TripPart[] = raw.trips.map(([id, serviceId, patternId, headsign, times, ex]) => {
    const n = times.length / 2;
    const arr = new Int32Array(n);
    const dep = new Int32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      arr[i] = prev + times[2 * i]!;
      dep[i] = arr[i]! + times[2 * i + 1]!;
      prev = dep[i]!;
    }
    const s = ex?.s;
    const seqs = Array.isArray(s) ? s : Array.from({ length: n }, (_, i) => (s ?? 0) + i);
    return {
      id,
      routeId: ex?.r ?? patternRoute.get(patternId) ?? '',
      serviceId,
      patternId,
      headsign,
      seqs,
      arr,
      dep,
      pickup: ex?.p ?? new Uint8Array(n),
      dropoff: ex?.d ?? new Uint8Array(n),
    };
  });
  const model = assembleModel({
    version: raw.version,
    importedAt: raw.importedAt,
    validFrom: raw.validFrom,
    validUntil: raw.validUntil,
    routes: raw.routes,
    stops: raw.stops.map(([id, name, lat, lon, parent, platform]) => ({
      id,
      name,
      lat,
      lon,
      parent,
      platform,
    })),
    calendar,
    exceptions,
    patterns,
    trips,
  });
  model.cityData = raw.cityData;
  return model;
}
