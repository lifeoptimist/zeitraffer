import { describe, expect, it } from 'vitest';
import { decodeTrack } from '@dl/shared';
import { buildVehicles, departures, vehicleDetail } from '../src/core/live.js';
import { fromRaw, toRaw } from '../src/core/modelData.js';
import { zonedToEpoch } from '../src/core/time.js';
import { TZ, hms, makeModel } from './helpers.js';

const opts = { tz: TZ, trackStepMs: 1000, trackHorizonMs: 12_000 };

describe('Kompaktformat (toRaw / fromRaw)', () => {
  const model = makeModel(
    [
      { id: 'A', times: [hms(12), hms(12, 5), hms(12, 10), hms(12, 15)] },
      {
        id: 'B',
        times: [hms(12, 3), hms(12, 8), hms(12, 13), hms(12, 18)],
        dep: [hms(12, 3), hms(12, 9), hms(12, 13), hms(12, 18)],
      },
      { id: 'N', service: 'WD', times: [hms(23, 55), hms(24, 0), hms(24, 5), hms(24, 10)] },
    ],
    { days: '1111100', exceptions: [['WD', 20261221, 2]] },
  );

  it('übersteht JSON-Serialisierung ohne Informationsverlust', () => {
    const raw = JSON.parse(JSON.stringify(toRaw(model)));
    const back = fromRaw(raw);
    expect(back.trips.size).toBe(model.trips.size);
    expect(back.stops.size).toBe(model.stops.size);
    expect(back.validFrom).toBe(model.validFrom);
    expect(back.validUntil).toBe(model.validUntil);
    for (const [id, t] of model.trips) {
      const b = back.trips.get(id)!;
      expect([...b.arr]).toEqual([...t.arr]);
      expect([...b.dep]).toEqual([...t.dep]);
      expect(b.headsign).toBe(t.headsign);
      expect(b.serviceId).toBe(t.serviceId);
    }
    // erneutes Serialisieren ergibt dasselbe Ergebnis
    expect(toRaw(back)).toEqual(raw);
  });

  it('liefert dieselben Fahrzeuge und Abfahrten', () => {
    const back = fromRaw(JSON.parse(JSON.stringify(toRaw(model))));
    for (const [h, m] of [
      [12, 7],
      [12, 9],
      [24, 2],
    ] as const) {
      const now = zonedToEpoch(2026, 12, 22, h, m, 30, TZ);
      const a = buildVehicles(model, null, now, opts);
      const b = buildVehicles(back, null, now, opts);
      expect(b.length).toBe(a.length);
      b.forEach((v, i) => {
        expect(v.id).toBe(a[i]!.id);
        expect(v.state).toBe(a[i]!.state);
        const ta = decodeTrack(a[i]!.track);
        const tb = decodeTrack(v.track);
        expect(tb.length).toBe(ta.length);
        tb.forEach(([lon, lat], k) => {
          expect(Math.abs(lon - ta[k]![0])).toBeLessThan(3e-5); // ~2 m
          expect(Math.abs(lat - ta[k]![1])).toBeLessThan(3e-5);
        });
        expect(v.delay).toBe(a[i]!.delay);
      });
      for (const v of a) {
        expect(vehicleDetail(back, null, v.id, now, TZ)?.stops.length).toBe(
          vehicleDetail(model, null, v.id, now, TZ)?.stops.length,
        );
      }
      expect(departures(back, null, 'S1', now, TZ)).toEqual(departures(model, null, 'S1', now, TZ));
    }
  });
});
