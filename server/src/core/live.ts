/**
 * Live-Berechnung: welche Fahrten laufen gerade, wo sind sie, wann kommen sie?
 */
import type {
  ServiceAlert,
  Departure,
  LineSchema,
  LiveVehicle,
  PositionSource,
  StopDepartures,
  UpcomingStop,
  VehicleDetail,
} from '@dl/shared';
import { encodeTrack } from '@dl/shared';
import { bearingXY, toLonLat, toXY } from '../geo/geo.js';
import type { RealtimeSnapshot, TripRealtime } from '../rt/decode.js';
import { type Model, type Trip, stationOf } from './modelData.js';
import {
  type Delays,
  type EffectiveTimes,
  POST_ARRIVAL,
  PRE_DEPARTURE,
  positionAt,
  predictTimes,
  propagateDelays,
} from './trip.js';
import { type ServiceDate, addDays, localDateOf, serviceDayOrigin } from './time.js';

export interface TripInstance {
  trip: Trip;
  date: ServiceDate;
  /** Nullpunkt des Betriebstags (Unix-ms) */
  origin: number;
}

export interface Prediction {
  times: EffectiveTimes;
  delays: Delays | null;
  canceled: boolean;
  realtime: boolean;
  /** Rohdaten der Meldung (für Alter und Hinweise) */
  info?: TripRealtime;
}

/** Ein TLMS-Wegpunkt (bereits geparst) */
export interface TlmsPoint {
  line: string;
  run: number | null;
  lon: number;
  lat: number;
  time: number; // Unix-ms
}

const originCache = new Map<string, number>();
function origin(date: ServiceDate, tz: string): number {
  const k = `${date}|${tz}`;
  let o = originCache.get(k);
  if (o === undefined) {
    o = serviceDayOrigin(date, tz);
    if (originCache.size > 64) originCache.clear();
    originCache.set(k, o);
  }
  return o;
}

/**
 * Alle Fahrten, deren (erweitertes) Zeitfenster [von, bis] berührt.
 * Berücksichtigt Vortage für Fahrten mit Zeiten über 24:00.
 */
export function tripsInWindow(
  model: Model,
  fromMs: number,
  toMs: number,
  tz: string,
): TripInstance[] {
  const out: TripInstance[] = [];
  const lookback = Math.ceil(model.maxTime / 86_400) + 1;
  const today = localDateOf(toMs, tz);
  for (let back = 0; back <= lookback; back++) {
    const date = addDays(today, -back);
    const o = origin(date, tz);
    const active = model.calendar.activeServices(date);
    if (!active.size) continue;
    const from = (fromMs - o) / 1000;
    const to = (toMs - o) / 1000;
    for (const trip of model.tripList) {
      if (trip.end < from || trip.start > to) continue;
      if (!active.has(trip.serviceId)) continue;
      out.push({ trip, date, origin: o });
    }
  }
  return out;
}

function rtFor(rt: RealtimeSnapshot | null, inst: TripInstance): TripRealtime | undefined {
  if (!rt) return undefined;
  return rt.trips.get(`${inst.trip.id}|${inst.date}`) ?? rt.trips.get(`${inst.trip.id}|`);
}

export function predict(inst: TripInstance, rt: RealtimeSnapshot | null): Prediction {
  const r = rtFor(rt, inst);
  if (!r) return { times: inst.trip.eff, delays: null, canceled: false, realtime: false };
  if (r.canceled)
    return { times: inst.trip.eff, delays: null, canceled: true, realtime: true, info: r };
  // Nur Hinweise, keine Zeiten: wie ohne Echtzeit rechnen
  if (!r.updates.length)
    return { times: inst.trip.eff, delays: null, canceled: false, realtime: false, info: r };
  const delays = propagateDelays(
    inst.trip.seqs,
    r.updates,
    { arr: inst.trip.arr, dep: inst.trip.dep },
    inst.origin / 1000,
  );
  return {
    times: predictTimes(inst.trip.eff, delays),
    delays,
    canceled: false,
    realtime: true,
    info: r,
  };
}

/** Alter der Meldung in Sekunden (Zeitstempel der Fahrt, sonst des Feeds) */
export function realtimeAge(
  pred: Prediction,
  rt: RealtimeSnapshot | null,
  nowMs: number,
): number | undefined {
  if (!pred.realtime || !rt) return undefined;
  const ts = pred.info?.timestamp ?? rt.feedTime;
  return Math.max(0, Math.round((nowMs - ts) / 1000));
}

export function alertsOf(pred: Prediction, rt: RealtimeSnapshot | null): ServiceAlert[] {
  if (!rt || !pred.info?.alerts) return [];
  return pred.info.alerts.map((i) => rt.alerts[i]!).filter(Boolean);
}

export function vehicleId(inst: TripInstance): string {
  return `${inst.trip.id}@${inst.date}`;
}

/** Projiziert einen TLMS-Punkt auf die Fahrt; liefert die Distanz entlang der Linie. */
export function matchTlms(
  trip: Trip,
  estimateS: number,
  points: TlmsPoint[],
  maxAlong = 900,
  maxAcross = 60,
): { s: number; point: TlmsPoint } | null {
  const routeName = trip.routeId;
  let best: { s: number; point: TlmsPoint; score: number } | null = null;
  for (const p of points) {
    if (p.line !== routeName) continue;
    const loc = trip.pattern.line.locate(
      toXY([p.lon, p.lat]),
      Math.max(0, estimateS - maxAlong),
      estimateS + maxAlong,
    );
    if (loc.d > maxAcross) continue;
    const score = Math.abs(loc.s - estimateS);
    if (!best || score < best.score) best = { s: loc.s, point: p, score };
  }
  return best ? { s: best.s, point: best.point } : null;
}

export interface SnapshotOptions {
  tz: string;
  trackStepMs: number;
  trackHorizonMs: number;
  /** TLMS-Punkte nach Linienname (route_short_name); leer = aus */
  tlms?: TlmsPoint[];
}

export function buildVehicles(
  model: Model,
  rt: RealtimeSnapshot | null,
  nowMs: number,
  opts: SnapshotOptions,
): LiveVehicle[] {
  const { tz, trackStepMs, trackHorizonMs } = opts;
  const steps = Math.round(trackHorizonMs / trackStepMs);
  const instances = tripsInWindow(
    model,
    nowMs - (POST_ARRIVAL + 600) * 1000,
    nowMs + (PRE_DEPARTURE + 600) * 1000,
    tz,
  );
  // TLMS-Punkte nach Linienname → wir brauchen route_id-Vergleich
  const tlmsByRoute = new Map<string, TlmsPoint[]>();
  if (opts.tlms?.length) {
    const nameToRoutes = new Map<string, string[]>();
    for (const r of model.routes.values()) {
      if (r.mode !== 'tram') continue;
      const l = nameToRoutes.get(r.name) ?? [];
      l.push(r.id);
      nameToRoutes.set(r.name, l);
    }
    for (const p of opts.tlms) {
      for (const rid of nameToRoutes.get(p.line) ?? []) {
        const l = tlmsByRoute.get(rid) ?? [];
        l.push({ ...p, line: rid });
        tlmsByRoute.set(rid, l);
      }
    }
  }

  const vehicles: LiveVehicle[] = [];
  for (const inst of instances) {
    const pred = predict(inst, rt);
    if (pred.canceled) continue;
    const t0 = (nowMs - inst.origin) / 1000;
    const pos = positionAt(t0, pred.times, inst.trip.pattern.stopDist, inst.trip.motion);
    if (!pos) continue;
    const trip = inst.trip;
    const line = trip.pattern.line;

    // TLMS-Abgleich (nur Tram)
    let offset = 0;
    let source: PositionSource = pred.realtime ? 'realtime' : 'schedule';
    const tl = tlmsByRoute.get(trip.routeId);
    if (tl?.length) {
      const m = matchTlms(trip, pos.s, tl);
      if (m) {
        const tAt = (m.point.time - inst.origin) / 1000;
        const estAt = positionAt(tAt, pred.times, trip.pattern.stopDist, trip.motion);
        if (estAt) {
          offset = m.s - estAt.s;
          source = 'tlms';
        }
      }
    }

    const pts: [number, number][] = [];
    for (let k = 0; k <= steps; k++) {
      const t = t0 + (k * trackStepMs) / 1000;
      const p = k === 0 ? pos : positionAt(t, pred.times, trip.pattern.stopDist, trip.motion);
      const s = Math.max(0, Math.min(line.length, (p ?? pos).s + offset));
      pts.push(toLonLat(line.at(s)));
    }

    const n = trip.pattern.stopIds.length;
    const nextIdx = pos.state === 'moving' ? Math.min(pos.index + 1, n - 1) : pos.index;
    let delay: number | null = null;
    if (pred.delays) {
      delay = Math.round(
        pos.state === 'moving' ? pred.delays.arr[nextIdx]! : pred.delays.dep[pos.index]!,
      );
    }
    const nextStop = model.stops.get(trip.pattern.stopIds[nextIdx]!)?.name ?? '';
    const exact = trip.pattern.segExact;
    const segIdx = Math.min(pos.index, exact.length - 1);
    const geometry =
      trip.pattern.quality === 'exact'
        ? 'exact'
        : segIdx >= 0 && exact[segIdx]
          ? 'exact'
          : 'approx';

    // Richtung: kurzes Stück voraus, am Linienende zurück
    const sNow = Math.max(0, Math.min(line.length, pos.s + offset));
    const ahead = Math.min(line.length, sNow + 12);
    const bearing =
      ahead - sNow > 1
        ? bearingXY(line.at(sNow), line.at(ahead))
        : bearingXY(line.at(Math.max(0, sNow - 12)), line.at(sNow));

    vehicles.push({
      id: vehicleId(inst),
      bearing: Math.round(bearing),
      tripId: trip.id,
      lineId: trip.routeId,
      headsign: trip.headsign,
      delay,
      source,
      geometry,
      state: pos.state,
      nextStop,
      track: encodeTrack(pts),
      rtAge: realtimeAge(pred, rt, nowMs),
      alert: alertsOf(pred, rt).some((a) => a.disruption) || undefined,
    });
  }
  return vehicles;
}

export function findInstance(model: Model, id: string, tz: string): TripInstance | null {
  const at = id.lastIndexOf('@');
  if (at < 0) return null;
  const trip = model.trips.get(id.slice(0, at));
  const date = Number(id.slice(at + 1));
  if (!trip || !Number.isFinite(date)) return null;
  return { trip, date, origin: origin(date, tz) };
}

export function vehicleDetail(
  model: Model,
  rt: RealtimeSnapshot | null,
  id: string,
  nowMs: number,
  tz: string,
): VehicleDetail | null {
  const inst = findInstance(model, id, tz);
  if (!inst) return null;
  const pred = predict(inst, rt);
  const trip = inst.trip;
  const t = (nowMs - inst.origin) / 1000;
  const pos = positionAt(t, pred.times, trip.pattern.stopDist, trip.motion);
  const stops: UpcomingStop[] = trip.pattern.stopIds.map((sid, k) => {
    const scheduled = inst.origin + trip.dep[k]! * 1000;
    const predicted = pred.delays ? inst.origin + pred.times.dep[k]! * 1000 : null;
    const ref = predicted ?? scheduled;
    return {
      stopId: sid,
      stationId: stationOf(model, sid),
      name: model.stops.get(sid)?.name ?? sid,
      scheduled,
      predicted: predicted !== null ? Math.round(predicted) : null,
      passed: pos ? k < pos.index || (k === pos.index && pos.state === 'moving') : ref < nowMs,
      skipped: pred.delays?.skipped[k] ? true : undefined,
    };
  });
  let delay: number | null = null;
  if (pred.delays && pos) {
    const idx = pos.state === 'moving' ? Math.min(pos.index + 1, stops.length - 1) : pos.index;
    delay = Math.round(pred.delays.dep[idx]!);
  }
  const route = model.routes.get(trip.routeId)!;
  return {
    id,
    tripId: trip.id,
    lineId: route.id,
    headsign: trip.headsign,
    delay,
    source: pred.realtime ? 'realtime' : 'schedule',
    geometry: trip.pattern.quality,
    stops,
    alerts: alertsOf(pred, rt),
    rtAge: realtimeAge(pred, rt, nowMs),
  };
}

export function departures(
  model: Model,
  rt: RealtimeSnapshot | null,
  stationId: string,
  nowMs: number,
  tz: string,
  windowMin = 90,
  limit = 30,
): StopDepartures | null {
  const station = model.stations.find((s) => s.id === stationId);
  const calls = model.stationCalls.get(stationId);
  if (!station || !calls) return null;
  const fromMs = nowMs - 5 * 60_000;
  const toMs = nowMs + windowMin * 60_000;
  const lookback = Math.ceil(model.maxTime / 86_400) + 1;
  const today = localDateOf(nowMs, tz);
  const out: Departure[] = [];
  for (let back = 0; back <= lookback; back++) {
    const date = addDays(today, -back);
    const o = origin(date, tz);
    const active = model.calendar.activeServices(date);
    for (const { trip, index } of calls) {
      if (!active.has(trip.serviceId)) continue;
      if (index === trip.pattern.stopIds.length - 1) continue; // Endhaltestelle: keine Abfahrt
      if (trip.pickup[index] === 1) continue; // kein Einstieg
      const scheduled = o + trip.dep[index]! * 1000;
      if (scheduled < fromMs - 30 * 60_000 || scheduled > toMs) continue;
      const inst: TripInstance = { trip, date, origin: o };
      const pred = predict(inst, rt);
      const predicted = pred.delays ? Math.round(o + pred.times.dep[index]! * 1000) : null;
      const effective = predicted ?? scheduled;
      if (effective < nowMs - 30_000 || effective > toMs) continue;
      const stop = model.stops.get(trip.pattern.stopIds[index]!);
      out.push({
        tripId: trip.id,
        vehicleId: vehicleId(inst),
        lineId: trip.routeId,
        headsign: trip.headsign,
        platform: stop?.platform ?? null,
        scheduled,
        predicted,
        delay: pred.delays ? Math.round(pred.delays.dep[index]!) : null,
        canceled: pred.canceled,
        realtime: pred.realtime,
        alert: alertsOf(pred, rt).some((a) => a.disruption) || undefined,
      });
    }
  }
  out.sort((a, b) => (a.predicted ?? a.scheduled) - (b.predicted ?? b.scheduled));
  return { stop: station, generatedAt: nowMs, departures: out.slice(0, limit) };
}

const schemaCache = new WeakMap<Model, Map<string, string[]>>();

/** Stationsfolge der häufigsten (langen) Fahrtvariante einer Linie */
export function lineTrunk(model: Model, lineId: string): string[] | null {
  let cache = schemaCache.get(model);
  if (!cache) {
    cache = new Map();
    schemaCache.set(model, cache);
  }
  const hit = cache.get(lineId);
  if (hit) return hit;
  const counts = new Map<Trip['pattern'], number>();
  for (const t of model.tripList)
    if (t.routeId === lineId) counts.set(t.pattern, (counts.get(t.pattern) ?? 0) + 1);
  if (!counts.size) return null;
  const maxLen = Math.max(...[...counts.keys()].map((p) => p.stopIds.length));
  let best: Trip['pattern'] | null = null;
  let bestN = -1;
  for (const [p, n] of counts)
    if (p.stopIds.length >= 0.7 * maxLen && n > bestN) {
      best = p;
      bestN = n;
    }
  const stations = best!.stopIds.map((id) => stationOf(model, id));
  cache.set(lineId, stations);
  return stations;
}

/**
 * Schema einer Linie: Stationen des Hauptwegs und alle laufenden Fahrzeuge,
 * auf diesen Weg abgebildet (Fahrten auf Abzweigen erscheinen, sobald sie den
 * Hauptweg berühren).
 */
export function lineSchema(
  model: Model,
  rt: RealtimeSnapshot | null,
  lineId: string,
  nowMs: number,
  tz: string,
): LineSchema | null {
  const trunk = lineTrunk(model, lineId);
  if (!trunk) return null;
  const index = new Map<string, number>();
  trunk.forEach((id, i) => {
    if (!index.has(id)) index.set(id, i);
  });
  const vehicles: LineSchema['vehicles'] = [];
  for (const inst of tripsInWindow(model, nowMs - 60_000, nowMs + 60_000, tz)) {
    const trip = inst.trip;
    if (trip.routeId !== lineId) continue;
    const pred = predict(inst, rt);
    if (pred.canceled) continue;
    const pos = positionAt(
      (nowMs - inst.origin) / 1000,
      pred.times,
      trip.pattern.stopDist,
      trip.motion,
    );
    if (!pos) continue;
    const ids = trip.pattern.stopIds;
    const dist = trip.pattern.stopDist;
    const at = (k: number) => index.get(stationOf(model, ids[k]!));
    // letzter Hauptweg-Halt bis hier, nächster danach
    let ip = -1;
    for (let k = pos.index; k >= 0; k--)
      if (at(k) !== undefined) {
        ip = k;
        break;
      }
    let inx = -1;
    for (let k = pos.index + 1; k < ids.length; k++)
      if (at(k) !== undefined) {
        inx = k;
        break;
      }
    let p: number;
    let dir: 1 | -1;
    if (ip >= 0 && inx >= 0) {
      const a = at(ip)!;
      const b = at(inx)!;
      if (a === b || Math.abs(a - b) > 3) continue;
      const span = dist[inx]! - dist[ip]!;
      const f = span > 0 ? Math.max(0, Math.min(1, (pos.s - dist[ip]!) / span)) : 0;
      p = a + (b - a) * f;
      dir = b > a ? 1 : -1;
    } else if (ip >= 0 && ip === pos.index && pos.state !== 'moving') {
      // am Endhalt bzw. letzter Hauptweg-Halt: Richtung aus dem Weg davor
      let prev = -1;
      for (let k = ip - 1; k >= 0; k--)
        if (at(k) !== undefined && at(k) !== at(ip)) {
          prev = k;
          break;
        }
      if (prev < 0) continue;
      p = at(ip)!;
      dir = p > at(prev)! ? 1 : -1;
    } else continue;
    const n = ids.length;
    const nextIdx = pos.state === 'moving' ? Math.min(pos.index + 1, n - 1) : pos.index;
    vehicles.push({
      id: vehicleId(inst),
      pos: Math.round(p * 1000) / 1000,
      dir,
      delay: pred.delays
        ? Math.round(
            pos.state === 'moving' ? pred.delays.arr[nextIdx]! : pred.delays.dep[pos.index]!,
          )
        : null,
      headsign: trip.headsign,
    });
  }
  return {
    lineId,
    stations: trunk.map((id) => ({
      id,
      name: model.stations.find((s) => s.id === id)?.name ?? model.stops.get(id)?.name ?? id,
    })),
    vehicles,
  };
}
