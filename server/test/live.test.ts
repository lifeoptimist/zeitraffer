import { describe, expect, it } from 'vitest';
import { decodeTrack } from '@dl/shared';
import {
  buildVehicles,
  departures,
  lineSchema,
  matchTlms,
  tripsInWindow,
  vehicleDetail,
} from '../src/core/live.js';
import { serviceDayOrigin, zonedToEpoch } from '../src/core/time.js';
import type { RealtimeSnapshot } from '../src/rt/realtime.js';
import { Polyline, toXY } from '../src/geo/geo.js';
import { STOP_COORDS, TZ, hms, makeModel } from './helpers.js';

const opts = { tz: TZ, trackStepMs: 1000, trackHorizonMs: 12_000 };
const at = (y: number, mo: number, d: number, h: number, mi = 0, s = 0) =>
  zonedToEpoch(y, mo, d, h, mi, s, TZ);

describe('tripsInWindow / Mitternacht', () => {
  it('findet Fahrten des Vortags mit Zeiten über 24:00', () => {
    // Fahrt startet 23:55 und endet 24:10 (= 00:10 des Folgetags)
    const model = makeModel([
      { id: 'N', times: [hms(23, 55), hms(24, 0), hms(24, 5), hms(24, 10)] },
    ]);
    const now = at(2026, 12, 20, 0, 2); // 00:02 Uhr
    const inst = tripsInWindow(model, now, now, TZ);
    expect(inst).toHaveLength(1);
    expect(inst[0]!.date).toBe(20261219);
    const v = buildVehicles(model, null, now, opts);
    expect(v).toHaveLength(1);
    expect(v[0]!.state).toBe('moving');
    expect(v[0]!.id).toBe('N@20261219');
  });

  it('zählt eine Fahrt nicht doppelt, wenn sie an zwei Tagen fährt', () => {
    const model = makeModel([{ id: 'D', times: [hms(12), hms(12, 5), hms(12, 10), hms(12, 15)] }]);
    const now = at(2026, 12, 19, 12, 7);
    expect(buildVehicles(model, null, now, opts)).toHaveLength(1);
  });

  it('berücksichtigt Fahrten über mehrere Tage (Zeiten > 48 h)', () => {
    const model = makeModel([
      { id: 'L', times: [hms(47, 50), hms(48, 0), hms(48, 10), hms(48, 20)] },
    ]);
    const now = at(2026, 12, 21, 0, 5); // zwei Tage nach dem Betriebstag 19.12.
    const v = buildVehicles(model, null, now, opts);
    expect(v).toHaveLength(1);
    expect(v[0]!.id).toBe('L@20261219');
  });

  it('beachtet Betriebstage und Ausnahmen', () => {
    const model = makeModel([{ id: 'W', times: [hms(12), hms(12, 5), hms(12, 10), hms(12, 15)] }], {
      days: '1111100', // nur Mo–Fr
      exceptions: [['WD', 20261221, 2]], // Montag 21.12. entfällt
    });
    expect(buildVehicles(model, null, at(2026, 12, 19, 12, 7), opts)).toHaveLength(0); // Samstag
    expect(buildVehicles(model, null, at(2026, 12, 21, 12, 7), opts)).toHaveLength(0); // Ausnahme
    expect(buildVehicles(model, null, at(2026, 12, 22, 12, 7), opts)).toHaveLength(1);
  });

  it('nutzt den GTFS-Nullpunkt (12:00 − 12 h) auch bei Zeitumstellung', () => {
    // 29.03.2026: Umstellung auf Sommerzeit. 12:00 MESZ = 10:00 UTC, minus 12 h = 22:00 UTC,
    // also 23:00 Uhr MEZ am Vortag – nicht Mitternacht.
    const o = serviceDayOrigin(20260329, TZ);
    const noon = at(2026, 3, 29, 12);
    expect(noon - o).toBe(12 * 3600_000);
    expect(new Date(o).toISOString()).toBe('2026-03-28T22:00:00.000Z');
  });
});

describe('Echtzeit und Ausfälle', () => {
  const model = makeModel([{ id: 'T', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] }]);
  const date = 20261219;
  const now = at(2026, 12, 19, 12, 6);

  it('markiert Fahrzeuge mit Echtzeit und rechnet die Verspätung ein', () => {
    const rt: RealtimeSnapshot = {
      feedTime: now,
      alerts: [],
      trips: new Map([
        [`T|${date}`, { canceled: false, updates: [{ seq: 1, arrDelay: 120, depDelay: 120 }] }],
      ]),
    };
    const [withRt] = buildVehicles(model, rt, now, opts);
    const [noRt] = buildVehicles(model, null, now, opts);
    expect(withRt!.source).toBe('realtime');
    expect(withRt!.delay).toBe(120);
    expect(noRt!.source).toBe('schedule');
    expect(noRt!.delay).toBeNull();
    // Mit 2 min Verspätung ist das Fahrzeug weiter hinten
    const pRt = decodeTrack(withRt!.track)[0]!;
    const pPlan = decodeTrack(noRt!.track)[0]!;
    expect(pRt[0]).toBeLessThan(pPlan[0]);
  });

  it('zeigt ausgefallene Fahrten nicht als Fahrzeug, aber als Ausfall in der Abfahrtstafel', () => {
    const rt: RealtimeSnapshot = {
      feedTime: now,
      alerts: [],
      trips: new Map([[`T|${date}`, { canceled: true, updates: [] }]]),
    };
    expect(buildVehicles(model, rt, now, opts)).toHaveLength(0);
    const dep = departures(model, rt, 'S2', now, TZ)!;
    expect(dep.departures[0]!.canceled).toBe(true);
  });

  it('wendet Echtzeit eines anderen Betriebstags nicht an', () => {
    const rt: RealtimeSnapshot = {
      feedTime: now,
      alerts: [],
      trips: new Map([[`T|20261218`, { canceled: true, updates: [] }]]),
    };
    expect(buildVehicles(model, rt, now, opts)).toHaveLength(1);
  });
});

describe('Track für flüssige Animation', () => {
  it('liefert 13 Stützpunkte entlang der Geometrie', () => {
    const model = makeModel([{ id: 'T', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] }]);
    const now = at(2026, 12, 19, 12, 6);
    const [v] = buildVehicles(model, null, now, opts);
    const pts = decodeTrack(v!.track);
    expect(pts).toHaveLength(13);
    for (const [lon, lat] of pts) {
      expect(lat).toBeCloseTo(51.05, 4); // auf der Strecke
      expect(lon).toBeGreaterThan(13.7);
    }
    for (let i = 1; i < pts.length; i++) expect(pts[i]![0]).toBeGreaterThanOrEqual(pts[i - 1]![0]);
  });

  it('fehlende Geometrie wird als ungenau gekennzeichnet', () => {
    const model = makeModel([{ id: 'T', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] }]);
    const p = model.trips.get('T')!.pattern;
    p.quality = 'approx';
    p.segExact.fill(0);
    const [v] = buildVehicles(model, null, at(2026, 12, 19, 12, 6), opts);
    expect(v!.geometry).toBe('approx');
  });
});

describe('Fahrzeugdetails und Abfahrten', () => {
  const model = makeModel([
    { id: 'A', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] },
    { id: 'B', times: [hms(12, 10), hms(12, 14), hms(12, 18), hms(12, 22)] },
  ]);
  const now = at(2026, 12, 19, 12, 6);

  it('liefert nächste Halte mit Status', () => {
    const d = vehicleDetail(model, null, 'A@20261219', now, TZ)!;
    expect(d.stops.map((s) => s.passed)).toEqual([true, true, false, false]);
    expect(vehicleDetail(model, null, 'gibtsnicht@20261219', now, TZ)).toBeNull();
  });

  it('sortiert Abfahrten und lässt die Endhaltestelle weg', () => {
    const d = departures(model, null, 'S1', now, TZ)!;
    expect(d.departures.map((x) => x.tripId)).toEqual(['B']);
    expect(departures(model, null, 'S3', now, TZ)!.departures).toHaveLength(0);
  });
});

describe('TLMS-Abgleich', () => {
  it('projiziert einen nahen Punkt derselben Linie auf die Fahrt', () => {
    const model = makeModel([{ id: 'A', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] }]);
    const trip = model.trips.get('A')!;
    const line = new Polyline(STOP_COORDS.map(toXY));
    const m = matchTlms(trip, 1000, [{ line: 'R1', run: 1, lon: 13.7155, lat: 51.0501, time: 0 }]);
    expect(m).not.toBeNull();
    expect(m!.s).toBeGreaterThan(1000);
    expect(m!.s).toBeLessThan(line.length);
    // falsche Linie oder zu weit weg
    expect(
      matchTlms(trip, 1000, [{ line: 'X', run: 1, lon: 13.7155, lat: 51.05, time: 0 }]),
    ).toBeNull();
    expect(
      matchTlms(trip, 1000, [{ line: 'R1', run: 1, lon: 13.7155, lat: 51.06, time: 0 }]),
    ).toBeNull();
  });
});

describe('lineSchema', () => {
  it('bildet laufende Fahrzeuge als gebrochenen Index auf den Hauptweg ab', () => {
    const model = makeModel([
      { id: 'A', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] },
      { id: 'B', times: [hms(13), hms(13, 4), hms(13, 8), hms(13, 12)] },
    ]);
    const now = at(2026, 12, 18, 12, 6); // Freitag, A zwischen Halt 1 und 2
    const s = lineSchema(model, null, 'R1', now, TZ)!;
    expect(s.stations.map((x) => x.name)).toEqual(['Halt 0', 'Halt 1', 'Halt 2', 'Halt 3']);
    expect(s.vehicles).toHaveLength(1);
    const v = s.vehicles[0]!;
    expect(v.id).toBe('A@20261218');
    expect(v.dir).toBe(1);
    expect(v.pos).toBeGreaterThan(1);
    expect(v.pos).toBeLessThan(2);
  });

  it('liefert null für unbekannte Linien', () => {
    const model = makeModel([{ id: 'A', times: [hms(12), hms(12, 4), hms(12, 8), hms(12, 12)] }]);
    expect(lineSchema(model, null, 'X', Date.now(), TZ)).toBeNull();
  });
});
