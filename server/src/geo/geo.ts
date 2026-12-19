/**
 * Einfache Geometrie in einer lokalen, metrischen Projektion um Dresden.
 * Für ein Stadtgebiet ist die equirektanguläre Näherung auf < 0,1 % genau.
 */

export type LonLat = [number, number];
export type XY = [number, number];

const LAT0 = 51.05;
const M_PER_DEG_LAT = 111_132.954 - 559.822 * Math.cos(2 * rad(LAT0));
const M_PER_DEG_LON = 111_412.84 * Math.cos(rad(LAT0));

function rad(d: number): number {
  return (d * Math.PI) / 180;
}

export function toXY([lon, lat]: LonLat): XY {
  return [lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT];
}

export function toLonLat([x, y]: XY): LonLat {
  return [x / M_PER_DEG_LON, y / M_PER_DEG_LAT];
}

export function dist(a: XY, b: XY): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Projektion von p auf die Strecke a–b. t ∈ [0,1], d = Abstand. */
export function projectOnSegment(p: XY, a: XY, b: XY): { t: number; d: number; point: XY } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const point: XY = [a[0] + t * dx, a[1] + t * dy];
  return { t, d: dist(p, point), point };
}

/** Kursrichtung in Grad (0 = Nord, im Uhrzeigersinn) von a nach b. */
export function bearingXY(a: XY, b: XY): number {
  const deg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Polylinie mit kumulierten Distanzen für schnelles Abtasten. */
export class Polyline {
  readonly pts: XY[];
  readonly cum: Float64Array;

  constructor(pts: XY[]) {
    this.pts = pts;
    this.cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      this.cum[i] = this.cum[i - 1]! + dist(pts[i - 1]!, pts[i]!);
    }
  }

  get length(): number {
    return this.pts.length ? this.cum[this.pts.length - 1]! : 0;
  }

  /** Punkt bei Distanz s (geklemmt) */
  at(s: number): XY {
    const n = this.pts.length;
    if (n === 0) return [0, 0];
    if (n === 1 || s <= 0) return this.pts[0]!;
    if (s >= this.length) return this.pts[n - 1]!;
    // binäre Suche
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid]! <= s) lo = mid;
      else hi = mid;
    }
    const a = this.pts[lo]!;
    const b = this.pts[hi]!;
    const seg = this.cum[hi]! - this.cum[lo]!;
    const t = seg === 0 ? 0 : (s - this.cum[lo]!) / seg;
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }

  /** Nächste Lage eines Punkts auf der Linie, optional nur im Bereich [from, to]. */
  locate(p: XY, from = 0, to = Infinity): { s: number; d: number } {
    let best = { s: 0, d: Infinity };
    for (let i = 0; i + 1 < this.pts.length; i++) {
      if (this.cum[i + 1]! < from || this.cum[i]! > to) continue;
      const r = projectOnSegment(p, this.pts[i]!, this.pts[i + 1]!);
      if (r.d < best.d) {
        best = { s: this.cum[i]! + r.t * (this.cum[i + 1]! - this.cum[i]!), d: r.d };
      }
    }
    return best;
  }
}

/** Douglas-Peucker-Vereinfachung (für die Netzdarstellung im Client). */
export function simplify(pts: XY[], tolerance: number): XY[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = projectOnSegment(pts[i]!, pts[s]!, pts[e]!).d;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
