import { describe, expect, it } from 'vitest';
import { decodeTrack, encodeTrack } from '@dl/shared';
import { Polyline, dist, simplify, toLonLat, toXY } from '../src/geo/geo.js';
import { Network } from '../src/geo/network.js';
import { buildPatternShape, networkRouter } from '../src/geo/patternShape.js';
import { addDays, parseGtfsTime, weekdayOf } from '../src/core/time.js';

describe('Geo-Grundlagen', () => {
  it('Projektion ist umkehrbar und metrisch plausibel', () => {
    const a = toXY([13.7, 51.05]);
    const b = toXY([13.71, 51.05]);
    expect(dist(a, b)).toBeGreaterThan(690);
    expect(dist(a, b)).toBeLessThan(710);
    const back = toLonLat(a);
    expect(back[0]).toBeCloseTo(13.7, 9);
  });

  it('Polyline tastet Distanzen ab und findet Punkte', () => {
    const l = new Polyline([
      [0, 0],
      [100, 0],
      [100, 100],
    ]);
    expect(l.length).toBe(200);
    expect(l.at(150)).toEqual([100, 50]);
    expect(l.at(-5)).toEqual([0, 0]);
    expect(l.at(999)).toEqual([100, 100]);
    expect(l.locate([50, 10]).s).toBeCloseTo(50);
  });

  it('simplify entfernt überflüssige Punkte', () => {
    const pts: [number, number][] = [
      [0, 0],
      [1, 0.01],
      [2, 0],
      [3, 5],
    ];
    expect(simplify(pts, 0.5)).toEqual([
      [0, 0],
      [2, 0],
      [3, 5],
    ]);
  });

  it('Track-Kodierung ist verlustarm umkehrbar', () => {
    const pts: [number, number][] = [
      [13.73456, 51.04987],
      [13.7346, 51.0499],
    ];
    expect(decodeTrack(encodeTrack(pts))).toEqual(pts);
  });
});

describe('Zeit', () => {
  it('parst GTFS-Zeiten über 24 h', () => {
    expect(parseGtfsTime('29:08:00')).toBe(29 * 3600 + 8 * 60);
    expect(parseGtfsTime('')).toBeNull();
    expect(parseGtfsTime('x')).toBeNull();
  });
  it('rechnet Kalendertage über Monats- und Jahresgrenzen', () => {
    expect(addDays(20261231, 1)).toBe(20270101);
    expect(addDays(20260301, -1)).toBe(20260228);
    expect(weekdayOf(20261219)).toBe(5); // Samstag
  });
});

// Zwei Linien, die ein gemeinsames Stück haben, plus eine Lücke
const ll = (x: number, y: number): [number, number] => toLonLat([x, y]);
const base = toXY([13.7, 51.05]);
const P = (dx: number, dy: number) => ll(base[0] + dx, base[1] + dy);

describe('Netzgraph', () => {
  const net = new Network([
    { line: '1', parts: [[P(0, 0), P(500, 0), P(1000, 0)]] },
    // Linie 2 zweigt bei 500 ab (T-Kreuzung ohne gemeinsamen Stützpunkt, 2 m daneben)
    { line: '2', parts: [[P(500, 2), P(500, 600)]] },
    // Parallelstück, das kürzer wäre, aber zu einer fremden Linie gehört
    { line: '9', parts: [[P(0, 0), P(1000, 0)]] },
  ]);

  it('findet Wege über T-Kreuzungen', () => {
    const r = net.route(toXY(P(100, 5)), toXY(P(500, 500)), '2');
    expect(r).not.toBeNull();
    expect(r!.length).toBeGreaterThan(890);
    expect(r!.length).toBeLessThan(920);
  });

  it('bleibt auf der Strecke statt Luftlinie', () => {
    const r = net.route(toXY(P(0, 0)), toXY(P(1000, 0)), '1')!;
    expect(r.length).toBeCloseTo(1000, 0);
  });

  it('liefert null bei unplausiblem Umweg oder fehlendem Netz', () => {
    expect(net.route(toXY(P(0, 0)), toXY(P(0, 5000)), '1')).toBeNull();
  });

  it('Fahrtvariante mit fehlender Geometrie wird teilweise gerade verbunden', () => {
    const stops = [toXY(P(0, 0)), toXY(P(1000, 0)), toXY(P(1000, 3000))];
    const shape = buildPatternShape(stops, networkRouter(net, '1', new Map()));
    expect(shape.segExact).toEqual([true, false]);
    expect(shape.quality).toBe('partial');
    expect(shape.stopDist[2]! - shape.stopDist[1]!).toBeCloseTo(3000, 0);
  });

  it('ohne Netz ist alles Luftlinie', () => {
    const shape = buildPatternShape([toXY(P(0, 0)), toXY(P(300, 400))], null);
    expect(shape.quality).toBe('approx');
    expect(shape.stopDist[1]).toBeCloseTo(500);
  });
});
