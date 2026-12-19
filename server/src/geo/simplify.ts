/**
 * Vereinfacht Linienverläufe für den Export (Douglas-Peucker), ohne die
 * Haltepositionen zu verschieben: Halte werden als feste Stützpunkte eingefügt
 * und ihre Distanzen entlang der vereinfachten Linie neu berechnet.
 */
import { type LonLat, Polyline, type XY, dist, toLonLat, toXY } from './geo.js';

function segDist(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas-Peucker mit Pflichtpunkten (iterativ, ohne Rekursion) */
export function simplifyIdx(pts: XY[], keep: boolean[], tol: number): number[] {
  const n = pts.length;
  if (n <= 2) return pts.map((_, i) => i);
  const mark = new Uint8Array(n);
  mark[0] = 1;
  mark[n - 1] = 1;
  // an Pflichtpunkten teilen
  const stack: [number, number][] = [];
  let last = 0;
  for (let i = 1; i < n; i++) {
    if (keep[i] || i === n - 1) {
      mark[i] = 1;
      stack.push([last, i]);
      last = i;
    }
  }
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i]!, pts[a]!, pts[b]!);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      mark[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (mark[i]) out.push(i);
  return out;
}

export function simplifyWithStops(
  coords: LonLat[],
  stopDist: ArrayLike<number>,
  tol = 1.2,
): { coords: LonLat[]; stopDist: number[] } {
  const line = new Polyline(coords.map(toXY));
  if (line.pts.length < 3) return { coords, stopDist: Array.from(stopDist) };
  // Halte als Stützpunkte einfügen
  const pts: XY[] = [];
  const keep: boolean[] = [];
  const stopAt: number[] = [];
  let k = 0;
  const ns = stopDist.length;
  for (let i = 0; i < line.pts.length; i++) {
    const c = line.cum[i]!;
    while (k < ns && stopDist[k]! <= c + 1e-6) {
      if (Math.abs(stopDist[k]! - c) < 0.05) {
        stopAt.push(pts.length);
        pts.push(line.pts[i]!);
        keep.push(true);
        k++;
        // derselbe Punkt kann mehrere Halte tragen
        while (k < ns && Math.abs(stopDist[k]! - c) < 0.05) {
          stopAt.push(pts.length - 1);
          k++;
        }
        continue;
      }
      stopAt.push(pts.length);
      pts.push(line.at(stopDist[k]!));
      keep.push(true);
      k++;
    }
    if (
      stopAt.length &&
      stopAt[stopAt.length - 1] === pts.length - 1 &&
      dist(pts[pts.length - 1]!, line.pts[i]!) < 0.05
    )
      continue;
    pts.push(line.pts[i]!);
    keep.push(false);
  }
  while (k < ns) {
    stopAt.push(pts.length);
    pts.push(line.at(stopDist[k]!));
    keep.push(true);
    k++;
  }
  const idx = simplifyIdx(pts, keep, tol);
  const newIndex = new Map<number, number>();
  idx.forEach((oi, ni) => newIndex.set(oi, ni));
  const sp = idx.map((i) => pts[i]!);
  const out = new Polyline(sp);
  return {
    coords: sp.map((p) => toLonLat(p)),
    stopDist: stopAt.map((i) => out.cum[newIndex.get(i)!]!),
  };
}
