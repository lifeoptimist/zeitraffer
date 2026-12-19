/**
 * Erzeugt die Geometrie einer Fahrtvariante (Folge von Haltestellen) entlang
 * des Netzgraphen. Abschnitte ohne plausiblen Weg werden gerade verbunden und
 * markiert – so bleibt die Darstellung ehrlich.
 */
import type { GeometryQuality } from '@dl/shared';
import { type XY, dist } from './geo.js';
import type { Network } from './network.js';

export interface PatternShape {
  points: XY[];
  /** Distanz jeder Haltestelle entlang der Linie (m) */
  stopDist: number[];
  /** je Abschnitt: true = Netzgeometrie, false = Luftlinie */
  segExact: boolean[];
  quality: GeometryQuality;
}

/** Weg von a nach b; `i` ist der Index des Abschnitts in der Fahrtvariante */
export type RouteFn = (a: XY, b: XY, i: number) => XY[] | null;

export function buildPatternShape(stops: XY[], route: RouteFn | null): PatternShape {
  const points: XY[] = [];
  const stopDist: number[] = [];
  const segExact: boolean[] = [];
  let total = 0;

  const push = (p: XY) => {
    const last = points[points.length - 1];
    if (last) {
      const d = dist(last, p);
      if (d < 0.01) return;
      total += d;
    }
    points.push(p);
  };

  for (let i = 0; i < stops.length; i++) {
    if (i === 0) {
      const firstPath = stops.length > 1 && route ? route(stops[0]!, stops[1]!, 0) : null;
      push(firstPath?.[0] ?? stops[0]!);
      stopDist.push(0);
      continue;
    }
    const a = stops[i - 1]!;
    const b = stops[i]!;
    const path = route ? route(a, b, i - 1) : null;
    if (path && path.length >= 2) {
      // Den Startpunkt des Pfads nicht doppelt aufnehmen, falls er mit dem letzten Punkt übereinstimmt
      for (const p of path) push(p);
      segExact.push(true);
    } else {
      push(b);
      segExact.push(false);
    }
    stopDist.push(total);
  }

  const exact = segExact.filter(Boolean).length;
  let quality: GeometryQuality;
  if (!route) quality = 'approx';
  else if (exact === segExact.length) quality = 'exact';
  else if (exact === 0) quality = 'approx';
  else quality = 'partial';
  return { points, stopDist, segExact, quality };
}

/** Routenfunktion mit Cache für ein Netz und eine Linie */
export function networkRouter(
  net: Network | null,
  line: string,
  cache: Map<string, XY[] | null>,
  maxAttach = 80,
): RouteFn | null {
  if (!net) return null;
  return (a, b) => {
    const key = `${line}|${a[0].toFixed(1)},${a[1].toFixed(1)}|${b[0].toFixed(1)},${b[1].toFixed(1)}`;
    if (cache.has(key)) return cache.get(key)!;
    const r = net.route(a, b, line, maxAttach);
    const pts = r ? r.points : null;
    cache.set(key, pts);
    return pts;
  };
}

/**
 * Routenfunktion über mehrere Netze (z. B. je Fahrtrichtung ein Gleis):
 * nimmt den kürzesten gefundenen Weg.
 */
export function multiNetworkRouter(
  nets: Network[],
  line: string,
  cache: Map<string, XY[] | null>,
  maxAttach = 80,
): RouteFn | null {
  if (!nets.length) return null;
  return (a, b) => {
    const key = `m|${line}|${a[0].toFixed(1)},${a[1].toFixed(1)}|${b[0].toFixed(1)},${b[1].toFixed(1)}`;
    if (cache.has(key)) return cache.get(key)!;
    let best: { points: XY[]; length: number } | null = null;
    for (const n of nets) {
      const r = n.route(a, b, line, maxAttach);
      if (r && (!best || r.length < best.length)) best = r;
    }
    const pts = best ? best.points : null;
    cache.set(key, pts);
    return pts;
  };
}

/** Probiert mehrere Routenfunktionen nacheinander (z. B. Stadtnetz, dann OSM) */
export function chainRouters(...routers: (RouteFn | null)[]): RouteFn | null {
  const rs = routers.filter((r): r is RouteFn => !!r);
  if (!rs.length) return null;
  return (a, b, i) => {
    for (const r of rs) {
      const p = r(a, b, i);
      if (p && p.length >= 2) return p;
    }
    return null;
  };
}
