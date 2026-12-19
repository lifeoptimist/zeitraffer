/**
 * Erreichbarkeit („Wohin komme ich in x Minuten?“) per Connection Scan:
 * alle Fahrtabschnitte im Zeitfenster nach Abfahrt sortiert durchgehen und
 * die früheste Ankunft je Haltestelle merken. Umsteigen kostet 30 s,
 * Fußwege zwischen nahen Haltestellen (bis 400 m) sind erlaubt.
 */
import type { ReachResult } from '@dl/shared';
import type { RealtimeSnapshot } from '../rt/decode.js';
import { type Model, stationOf } from './modelData.js';
import { predict, tripsInWindow } from './live.js';

/** Gehen: 1,3 m/s bei Umwegfaktor 1,3 → 1 s je Meter Luftlinie */
const WALK_SEC_PER_M = 1.0;
const FOOT_MAX_M = 400;
const ORIGIN_MAX_M = 1000;
const TRANSFER_SEC = 30;

function meters(a: [number, number], b: [number, number]): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((b[0] - a[0]) * 111_320 * k, (b[1] - a[1]) * 110_540);
}

interface Net {
  index: Map<string, number>;
  coords: [number, number][];
  foot: { to: number; sec: number }[][];
}

const netCache = new WeakMap<Model, Net>();

function network(model: Model): Net {
  let net = netCache.get(model);
  if (net) return net;
  const index = new Map<string, number>();
  const coords: [number, number][] = [];
  for (const s of model.stations) {
    index.set(s.id, coords.length);
    coords.push([s.lon, s.lat]);
  }
  // Fußwege über ein Raster (~500 m) suchen
  const cell = (c: [number, number]) => `${Math.floor(c[0] / 0.007)}|${Math.floor(c[1] / 0.0045)}`;
  const grid = new Map<string, number[]>();
  coords.forEach((c, i) => {
    const k = cell(c);
    const l = grid.get(k) ?? [];
    l.push(i);
    grid.set(k, l);
  });
  const foot = coords.map((c, i) => {
    const out: { to: number; sec: number }[] = [];
    const gx = Math.floor(c[0] / 0.007);
    const gy = Math.floor(c[1] / 0.0045);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${gx + dx}|${gy + dy}`) ?? []) {
          if (j === i) continue;
          const d = meters(c, coords[j]!);
          if (d <= FOOT_MAX_M) out.push({ to: j, sec: d * WALK_SEC_PER_M });
        }
    return out;
  });
  net = { index, coords, foot };
  netCache.set(model, net);
  return net;
}

export function reachFrom(
  model: Model,
  rt: RealtimeSnapshot | null,
  origin: [number, number],
  nowMs: number,
  maxMin: number,
  tz: string,
): ReachResult {
  const net = network(model);
  const end = nowMs + maxMin * 60_000;
  const arrival = new Float64Array(net.coords.length).fill(Infinity);
  net.coords.forEach((c, i) => {
    const d = meters(origin, c);
    if (d <= ORIGIN_MAX_M) arrival[i] = nowMs + d * WALK_SEC_PER_M * 1000;
  });

  // Fahrtabschnitte [ab, an, von, nach, Fahrt]
  const conns: number[][] = [];
  const instances = tripsInWindow(model, nowMs, end, tz);
  instances.forEach((inst, ti) => {
    const pred = predict(inst, rt);
    if (pred.canceled) return;
    const t = inst.trip;
    const st = t.pattern.stopIds.map((id) => net.index.get(stationOf(model, id)) ?? -1);
    for (let i = 0; i + 1 < st.length; i++) {
      if (st[i]! < 0 || st[i + 1]! < 0) continue;
      if (pred.delays?.skipped[i]) continue;
      const dep = inst.origin + pred.times.dep[i]! * 1000;
      const arr = inst.origin + pred.times.arr[i + 1]! * 1000;
      if (dep < nowMs || dep > end) continue;
      conns.push([dep, arr, st[i]!, st[i + 1]!, ti, t.pickup[i]! === 1 ? 1 : 0]);
    }
  });
  conns.sort((a, b) => a[0]! - b[0]!);

  const onTrip = new Uint8Array(instances.length);
  for (const [dep, arr, from, to, ti, noPickup] of conns as [
    number,
    number,
    number,
    number,
    number,
    number,
  ][]) {
    if (!onTrip[ti]) {
      if (noPickup || arrival[from]! + TRANSFER_SEC * 1000 > dep) continue;
      onTrip[ti] = 1;
    }
    if (arr < arrival[to]!) {
      arrival[to] = arr;
      for (const f of net.foot[to]!) {
        const a = arr + f.sec * 1000;
        if (a < arrival[f.to]!) arrival[f.to] = a;
      }
    }
  }

  const points: [number, number, number][] = [];
  arrival.forEach((a, i) => {
    if (a <= end) {
      const c = net.coords[i]!;
      points.push([c[0], c[1], Math.round(((a - nowMs) / 60_000) * 10) / 10]);
    }
  });
  return { origin, at: nowMs, maxMin, points };
}
