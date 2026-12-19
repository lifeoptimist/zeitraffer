import { describe, expect, it } from 'vitest';
import {
  applyDwell,
  ease,
  positionAt,
  travelled,
  extrapolateDelay,
  predictTimes,
  propagateDelays,
  smoothTimes,
} from '../src/core/trip.js';

const dist = [0, 1000, 2000, 3000];

describe('smoothTimes', () => {
  it('verteilt Halte mit gleicher Minute anteilig nach Distanz', () => {
    // Halte 1 und 2 haben dieselbe Minute wie Halt 0, Halt 3 ist 3 min später
    const r = smoothTimes({ arr: [0, 0, 0, 180], dep: [0, 0, 0, 180], dist });
    expect(Array.from(r.arr)).toEqual([0, 60, 120, 180]);
    expect(Array.from(r.dep)).toEqual([0, 60, 120, 180]);
  });

  it('lässt streng steigende Zeiten unverändert', () => {
    const r = smoothTimes({ arr: [0, 60, 150, 200], dep: [0, 60, 150, 200], dist });
    expect(Array.from(r.arr)).toEqual([0, 60, 150, 200]);
  });

  it('setzt am Fahrtende 30 s je Abschnitt an', () => {
    const r = smoothTimes({ arr: [0, 60, 60, 60], dep: [0, 60, 60, 60], dist });
    expect(Array.from(r.arr)).toEqual([0, 60, 90, 120]);
  });

  it('korrigiert Abfahrt vor Ankunft', () => {
    const r = smoothTimes({ arr: [0, 100, 200, 300], dep: [0, 90, 200, 300], dist });
    expect(r.dep[1]).toBe(100);
  });
});

describe('applyDwell', () => {
  it('zieht die Ankunft vor, die Abfahrt bleibt', () => {
    const r = applyDwell(
      { arr: Float64Array.from([0, 120, 240, 360]), dep: Float64Array.from([0, 120, 240, 360]) },
      20,
    );
    expect(r.dep[1]).toBe(120);
    expect(r.arr[1]).toBe(100);
    expect(r.arr[0]).toBe(0); // Start und Ziel bleiben unverändert
    expect(r.arr[3]).toBe(360);
  });

  it('nimmt höchstens 40 % der vorherigen Fahrzeit', () => {
    const r = applyDwell(
      { arr: Float64Array.from([0, 30, 60]), dep: Float64Array.from([0, 30, 60]) },
      20,
    );
    expect(r.arr[1]).toBeCloseTo(18);
  });

  it('ändert nichts, wenn der Fahrplan schon Haltezeit hat', () => {
    const r = applyDwell(
      { arr: Float64Array.from([0, 100, 200]), dep: Float64Array.from([0, 160, 200]) },
      20,
    );
    expect(r.arr[1]).toBe(100);
  });
});

describe('propagateDelays', () => {
  const sched = { arr: [0, 120, 240, 360], dep: [0, 120, 240, 360] };
  const seqs = [0, 1, 2, 3];

  it('schreibt eine Verspätung auf folgende Halte fort', () => {
    const d = propagateDelays(seqs, [{ seq: 1, arrDelay: 60, depDelay: 90 }], sched, 0);
    // hinter der letzten Meldung baut sich die Verspätung langsam ab (4 % der Fahrzeit)
    expect(Array.from(d.arr)).toEqual([60, 60, 85, 80]);
    expect(Array.from(d.dep)).toEqual([60, 90, 85, 80]);
    expect(Array.from(d.known)).toEqual([1, 1, 1, 1]);
  });

  it('nutzt neuere Updates weiter hinten', () => {
    const d = propagateDelays(
      seqs,
      [
        { seq: 0, depDelay: 0 },
        { seq: 2, arrDelay: -30 },
      ],
      sched,
      0,
    );
    // Frühfahrt halbiert sich je Halt (Fahrzeug wartet)
    expect(Array.from(d.arr)).toEqual([0, 0, -30, -15]);
  });

  it('rechnet absolute Zeiten in Verspätung um', () => {
    const origin = 1_000_000;
    const d = propagateDelays(seqs, [{ seq: 1, arrTime: origin + 120 + 45 }], sched, origin);
    expect(d.arr[1]).toBe(45);
    expect(d.arr[3]).toBe(35);
  });

  it('übernimmt Updates zu unbekannten stop_sequences', () => {
    const d = propagateDelays(
      [0, 5, 10],
      [{ seq: 3, depDelay: 120 }],
      { arr: [0, 1, 2], dep: [0, 1, 2] },
      0,
    );
    expect(Array.from(d.arr)).toEqual([120, 120, 120]);
  });

  it('markiert ausgelassene Halte und ignoriert NO_DATA', () => {
    const d = propagateDelays(
      seqs,
      [
        { seq: 1, arrDelay: 30, skipped: true },
        { seq: 2, arrDelay: 999, noData: true },
      ],
      sched,
      0,
    );
    expect(d.skipped[1]).toBe(1);
    expect(d.arr[2]).toBe(25);
  });

  it('liefert ohne Updates keine bekannten Werte', () => {
    const d = propagateDelays(seqs, [], sched, 0);
    expect(Array.from(d.known)).toEqual([0, 0, 0, 0]);
  });
});

describe('predictTimes', () => {
  it('erzwingt eine monotone Zeitfolge', () => {
    const eff = { arr: Float64Array.from([0, 100, 200]), dep: Float64Array.from([0, 120, 200]) };
    const delays = {
      arr: Float64Array.from([300, 0, 0]),
      dep: Float64Array.from([300, 0, 0]),
      skipped: new Uint8Array(3),
      known: new Uint8Array([1, 1, 1]),
    };
    const p = predictTimes(eff, delays);
    expect(p.arr[1]).toBeGreaterThanOrEqual(p.dep[0]!);
    expect(p.dep[1]).toBeGreaterThanOrEqual(p.arr[1]!);
    expect(p.arr[2]).toBeGreaterThanOrEqual(p.dep[1]!);
  });

  it('fährt ausgelassene Halte ohne Halt durch', () => {
    const eff = { arr: Float64Array.from([0, 100, 200]), dep: Float64Array.from([0, 130, 200]) };
    const delays = {
      arr: new Float64Array(3),
      dep: new Float64Array(3),
      skipped: new Uint8Array([0, 1, 0]),
      known: new Uint8Array([1, 1, 1]),
    };
    const p = predictTimes(eff, delays);
    expect(p.dep[1]).toBe(p.arr[1]);
  });
});

describe('positionAt', () => {
  const times = {
    arr: Float64Array.from([0, 100, 220, 340]),
    dep: Float64Array.from([0, 120, 240, 340]),
  };

  it('steht an der Haltestelle während der Haltezeit', () => {
    expect(positionAt(110, times, dist)).toEqual({ s: 1000, state: 'stopped', index: 1 });
  });

  it('fährt zwischen zwei Halten', () => {
    const p = positionAt(170, times, dist)!;
    expect(p.state).toBe('moving');
    expect(p.index).toBe(1);
    expect(p.s).toBeGreaterThan(1400); // etwa Mitte des Abschnitts
    expect(p.s).toBeLessThan(1600);
  });

  it('bewegt sich monoton vorwärts', () => {
    let last = -1;
    for (let t = 0; t <= 340; t += 1) {
      const p = positionAt(t, times, dist)!;
      expect(p.s).toBeGreaterThanOrEqual(last);
      last = p.s;
    }
  });

  it('wartet vor Abfahrt an der Starthaltestelle', () => {
    expect(positionAt(-60, times, dist)?.state).toBe('waiting');
    expect(positionAt(-600, times, dist)).toBeNull();
  });

  it('verschwindet kurz nach Ankunft am Ziel', () => {
    expect(positionAt(345, times, dist)?.s).toBe(3000);
    expect(positionAt(400, times, dist)).toBeNull();
  });

  it('kommt mit einer Fahrt ohne Fahrzeit zurecht', () => {
    const z = { arr: Float64Array.from([0, 0]), dep: Float64Array.from([0, 0]) };
    expect(positionAt(0, z, [0, 500])).not.toBeNull();
  });

  it('ease ist stetig und bleibt in [0, 1]', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(-1)).toBe(0);
    expect(ease(2)).toBe(1);
  });
});

describe('travelled (Fahrprofil)', () => {
  it('fährt langsam an, bremst und kommt genau an', () => {
    const T = 100;
    const d = 1000;
    expect(travelled(0, T, d)).toBe(0);
    expect(travelled(T, T, d)).toBeCloseTo(d);
    // nach 5 s noch deutlich hinter gleichförmiger Fahrt
    expect(travelled(5, T, d)).toBeLessThan((5 / T) * d * 0.5);
    // kurz vor Ankunft fast da, aber langsam
    expect(d - travelled(T - 2, T, d)).toBeLessThan(5);
  });
  it('passt sich an, wenn die Zeit knapp ist', () => {
    const x = travelled(10, 20, 400);
    expect(x).toBeGreaterThan(150);
    expect(x).toBeLessThan(250);
    expect(travelled(20, 20, 400)).toBeCloseTo(400);
  });
  it('ist monoton', () => {
    let last = 0;
    for (let t = 0; t <= 60; t += 0.5) {
      const x = travelled(t, 60, 500, { acc: 0.7, dec: 0.8 });
      expect(x).toBeGreaterThanOrEqual(last - 1e-9);
      last = x;
    }
  });
});

describe('extrapolateDelay', () => {
  it('baut Verspätung ab und gleicht Frühfahrt aus', () => {
    expect(extrapolateDelay(120, 600, 3)).toBe(96);
    expect(extrapolateDelay(10, 600, 3)).toBe(0);
    expect(extrapolateDelay(-60, 120, 1)).toBe(-30);
  });
});
