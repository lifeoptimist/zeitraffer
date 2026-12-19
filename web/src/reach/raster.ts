/**
 * Zeichnet das Ergebnis von „Wohin komme ich?“ als Bild für die Karte:
 * je Rasterzelle die Minuten bis dorthin (Ankunft an einer Haltestelle plus
 * Fußweg), eingefärbt in drei Stufen.
 */
import type { ReachResult } from '@dl/shared';

export interface ReachImage {
  url: string;
  /** Ecken: links oben, rechts oben, rechts unten, links unten */
  coords: [[number, number], [number, number], [number, number], [number, number]];
}

/** Fußweg in Metern Luftlinie je Minute (1,3 m/s bei Umwegfaktor 1,3) */
const WALK_M_PER_MIN = 60;
const CELL_M = 70;

export function reachBands(maxMin: number): [number, number, number] {
  return [Math.round(maxMin / 3), Math.round((2 * maxMin) / 3), maxMin];
}

export function renderReach(r: ReachResult, maxMin: number, dark: boolean): ReachImage | null {
  const pts = r.points.filter((p) => p[2] < maxMin);
  if (!pts.length) return null;
  const lat0 = r.origin[1];
  const mx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const my = 110_540;
  let w = Infinity;
  let e = -Infinity;
  let s = Infinity;
  let n = -Infinity;
  for (const [lon, lat, m] of pts) {
    const rad = (maxMin - m) * WALK_M_PER_MIN;
    w = Math.min(w, lon - rad / mx);
    e = Math.max(e, lon + rad / mx);
    s = Math.min(s, lat - rad / my);
    n = Math.max(n, lat + rad / my);
  }
  const cols = Math.max(2, Math.min(900, Math.ceil(((e - w) * mx) / CELL_M)));
  const rows = Math.max(2, Math.min(900, Math.ceil(((n - s) * my) / CELL_M)));
  const cw = ((e - w) * mx) / cols; // Meter je Zelle
  const ch = ((n - s) * my) / rows;
  const grid = new Float32Array(cols * rows).fill(Infinity);
  for (const [lon, lat, m] of pts) {
    const rad = (maxMin - m) * WALK_M_PER_MIN;
    const cx = ((lon - w) * mx) / cw;
    const cy = ((n - lat) * my) / ch;
    const rx = Math.ceil(rad / cw);
    const ry = Math.ceil(rad / ch);
    const x0 = Math.max(0, Math.floor(cx - rx));
    const x1 = Math.min(cols - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const y1 = Math.min(rows - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5 - cy) * ch;
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) * cw;
        const t = m + Math.hypot(dx, dy) / WALK_M_PER_MIN;
        const k = y * cols + x;
        if (t < grid[k]!) grid[k] = t;
      }
    }
  }
  const [b1, b2] = reachBands(maxMin);
  // Bernstein in drei Stufen, nachts etwas kräftiger
  const a = dark ? [175, 125, 80] : [185, 135, 90];
  const col: [number, number, number][] = dark
    ? [
        [255, 150, 20],
        [255, 175, 60],
        [255, 205, 120],
      ]
    : [
        [235, 120, 0],
        [255, 160, 40],
        [255, 200, 110],
      ];
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cols, rows);
  for (let k = 0; k < grid.length; k++) {
    const t = grid[k]!;
    if (t >= maxMin) continue;
    const band = t < b1 ? 0 : t < b2 ? 1 : 2;
    const c = col[band]!;
    img.data[k * 4] = c[0];
    img.data[k * 4 + 1] = c[1];
    img.data[k * 4 + 2] = c[2];
    img.data[k * 4 + 3] = a[band]!;
  }
  ctx.putImageData(img, 0, 0);
  return {
    url: canvas.toDataURL('image/png'),
    coords: [
      [w, n],
      [e, n],
      [e, s],
      [w, s],
    ],
  };
}
