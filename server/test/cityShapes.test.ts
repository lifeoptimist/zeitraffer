import { describe, expect, it } from 'vitest';
import { applyCityData, stripCityData } from '../src/core/cityShapes.js';
import { fromRaw, toRaw } from '../src/core/modelData.js';
import { STOP_COORDS, hms, makeModel } from './helpers.js';

describe('Liniennetz der Stadt anwenden / entfernen', () => {
  const specs = [{ id: 'A', times: [hms(12), hms(12, 5), hms(12, 10), hms(12, 15)] }];

  it('entfernt Verläufe und Steige (Luftlinie zwischen den Halten)', () => {
    const m = makeModel(specs);
    m.stops.get('S1')!.platform = '2';
    stripCityData(m);
    const p = m.trips.get('A')!.pattern;
    expect(p.quality).toBe('approx');
    expect(p.coords).toHaveLength(STOP_COORDS.length);
    expect(m.stops.get('S1')!.platform).toBeNull();
    // übersteht das Kompaktformat
    expect(fromRaw(JSON.parse(JSON.stringify(toRaw(m)))).trips.get('A')!.pattern.quality).toBe(
      'approx',
    );
  });

  it('legt Fahrten auf die Strecke der Stadt und ordnet Steige zu', () => {
    const m = makeModel(specs);
    stripCityData(m);
    // Strecke mit leichtem Bogen nördlich der Halte
    const line = STOP_COORDS.flatMap(([lon, lat], i) =>
      i
        ? [[lon - 0.005, lat + 0.0004] as [number, number], [lon, lat] as [number, number]]
        : [[lon, lat] as [number, number]],
    );
    const stats = applyCityData(m, {
      fetchedAt: 0,
      tram: [{ line: '3', parts: [line] }],
      bus: [],
      platforms: [],
    });
    const p = m.trips.get('A')!.pattern;
    expect(stats.patterns).toBe(1);
    expect(p.quality).toBe('exact');
    expect(p.coords.length).toBeGreaterThan(STOP_COORDS.length);
    // Fahrzeiten passen zu den neuen Abständen
    const t = m.trips.get('A')!;
    expect(t.eff.arr).toHaveLength(4);
    expect(t.pattern.stopDist[3]).toBeGreaterThan(2000);
  });
});
