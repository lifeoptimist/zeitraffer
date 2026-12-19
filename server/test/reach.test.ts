import { describe, expect, it } from 'vitest';
import { reachFrom } from '../src/core/reach.js';
import { zonedToEpoch } from '../src/core/time.js';
import { STOP_COORDS, TZ, hms, makeModel } from './helpers.js';

describe('reachFrom', () => {
  it('findet die früheste Ankunft entlang einer Fahrt', () => {
    const model = makeModel([
      { id: 'A', times: [hms(12, 5), hms(12, 9), hms(12, 13), hms(12, 17)] },
      { id: 'B', times: [hms(12, 35), hms(12, 39), hms(12, 43), hms(12, 47)] },
    ]);
    const now = zonedToEpoch(2026, 12, 18, 12, 0, 0, TZ);
    const r = reachFrom(model, null, STOP_COORDS[0]!, now, 30, TZ);
    const min = (i: number) =>
      r.points.find((p) => p[0] === STOP_COORDS[i]![0] && p[1] === STOP_COORDS[i]![1])?.[2];
    expect(min(0)).toBe(0);
    expect(min(3)).toBeGreaterThanOrEqual(16);
    expect(min(3)).toBeLessThanOrEqual(18);
  });

  it('erreicht nichts mit der Bahn, wenn sie erst nach dem Zeitfenster fährt', () => {
    const model = makeModel([{ id: 'A', times: [hms(13), hms(13, 4), hms(13, 8), hms(13, 12)] }]);
    const now = zonedToEpoch(2026, 12, 18, 12, 0, 0, TZ);
    const r = reachFrom(model, null, STOP_COORDS[0]!, now, 30, TZ);
    // nur zu Fuß erreichbare Halte (bis 1 km)
    for (const p of r.points) expect(p[2]).toBeLessThan(17);
    expect(r.points.length).toBeLessThan(STOP_COORDS.length);
  });
});
