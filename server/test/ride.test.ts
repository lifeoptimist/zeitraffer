import { describe, expect, it } from 'vitest';
import { RideDetector, type RideSample } from '@dl/shared';

// ca. 10 m/s nach Osten, alle 5 s eine Meldung
const LAT = 51.05;
const lonAt = (m: number) => 13.7 + m / (111_320 * Math.cos((LAT * Math.PI) / 180));
function sample(t: number, meters: number, near: RideSample['near']): RideSample {
  return { t: t * 1000, pos: [lonAt(meters), LAT], acc: 15, near };
}

describe('RideDetector', () => {
  it('erkennt das mitfahrende Fahrzeug, stempelt und beendet die Fahrt', () => {
    const det = new RideDetector();
    const ev: string[] = [];
    for (let t = 0; t <= 200; t += 5) {
      const near = t <= 150 ? [{ id: 'A', d: 12 }, ...(t < 10 ? [{ id: 'B', d: 30 }] : [])] : [];
      for (const e of det.push(sample(t, t * 10, near))) ev.push(`${e.type}:${e.vehicleId}@${t}`);
    }
    expect(ev[0]).toBe('start:A@25');
    expect(ev).toContain('stamp:A@90');
    expect(ev.at(-1)).toBe('end:A@200');
  });

  it('erkennt nichts, wenn man an der Haltestelle neben der Bahn steht', () => {
    const det = new RideDetector();
    let started = false;
    for (let t = 0; t <= 120; t += 5)
      if (det.push(sample(t, 0, [{ id: 'A', d: 10 }])).some((e) => e.type === 'start'))
        started = true;
    expect(started).toBe(false);
  });

  it('wartet bei zwei gleich guten Kandidaten und respektiert „nicht diese Bahn“', () => {
    const det = new RideDetector();
    const both = [
      { id: 'A', d: 15 },
      { id: 'B', d: 16 },
    ];
    for (let t = 0; t <= 40; t += 5) expect(det.push(sample(t, t * 10, both))).toEqual([]);
    det.ignore('A');
    expect(det.push(sample(45, 450, both))).toEqual([{ type: 'start', vehicleId: 'B' }]);
  });
});
