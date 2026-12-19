import type { LineInfo, StopInfo } from '@dl/shared';
import { ServiceCalendar } from '../src/core/calendar.js';
import type { Model, Pattern, Stop, Trip } from '../src/core/model.js';
import { DEFAULT_DWELL, MOTION, applyDwell, smoothTimes } from '../src/core/trip.js';
import { type LonLat, Polyline, toXY } from '../src/geo/geo.js';

export const TZ = 'Europe/Berlin';

/** Gerade Ost-West-Strecke mit Halten im Abstand von ~700 m */
export const STOP_COORDS: LonLat[] = [
  [13.7, 51.05],
  [13.71, 51.05],
  [13.72, 51.05],
  [13.73, 51.05],
];

export function hms(h: number, m = 0, s = 0): number {
  return h * 3600 + m * 60 + s;
}

export interface TripSpec {
  id: string;
  service?: string;
  times: number[]; // Ankunft = Abfahrt je Halt
  dep?: number[];
}

export function makeModel(
  specs: TripSpec[],
  opts: {
    days?: string;
    start?: number;
    end?: number;
    exceptions?: [string, number, number][];
  } = {},
): Model {
  const stops = new Map<string, Stop>();
  STOP_COORDS.forEach(([lon, lat], i) => {
    stops.set(`S${i}`, { id: `S${i}`, name: `Halt ${i}`, lon, lat, parent: null, platform: null });
  });
  const route: LineInfo = {
    id: 'R1',
    name: '3',
    mode: 'tram',
    color: '#A8287F',
    textColor: '#FFFFFF',
    sort: 3,
  };
  const line = new Polyline(STOP_COORDS.map(toXY));
  const stopDist = Float64Array.from(STOP_COORDS.map((c) => line.locate(toXY(c)).s));
  const pattern: Pattern = {
    id: 0,
    routeId: 'R1',
    stopIds: STOP_COORDS.map((_, i) => `S${i}`),
    line,
    coords: STOP_COORDS,
    stopDist,
    segExact: new Uint8Array(STOP_COORDS.length - 1).fill(1),
    quality: 'exact',
  };
  const trips = new Map<string, Trip>();
  for (const s of specs) {
    const arr = Int32Array.from(s.times);
    const dep = Int32Array.from(s.dep ?? s.times);
    trips.set(s.id, {
      id: s.id,
      routeId: 'R1',
      serviceId: s.service ?? 'WD',
      pattern,
      headsign: 'Halt 3',
      motion: MOTION.tram,
      seqs: Int32Array.from(s.times.map((_, i) => i)),
      arr,
      dep,
      pickup: new Uint8Array(s.times.length),
      dropoff: new Uint8Array(s.times.length),
      eff: applyDwell(smoothTimes({ arr, dep, dist: stopDist }), DEFAULT_DWELL.tram),
      start: arr[0]!,
      end: arr[arr.length - 1]!,
    });
  }
  const exceptions = new Map<string, Map<number, number>>();
  for (const [sid, date, type] of opts.exceptions ?? []) {
    const m = exceptions.get(sid) ?? new Map<number, number>();
    m.set(date, type);
    exceptions.set(sid, m);
  }
  const calendar = new ServiceCalendar(
    new Map([
      [
        'WD',
        { days: opts.days ?? '1111111', start: opts.start ?? 20260101, end: opts.end ?? 20271231 },
      ],
    ]),
    exceptions,
  );
  const tripList = [...trips.values()];
  const stations: StopInfo[] = [...stops.values()].map((s) => ({
    id: s.id,
    name: s.name,
    lat: s.lat,
    lon: s.lon,
    lines: ['R1'],
    modes: ['tram'],
  }));
  const stationCalls = new Map<string, { trip: Trip; index: number }[]>();
  for (const t of tripList) {
    t.pattern.stopIds.forEach((sid, index) => {
      const l = stationCalls.get(sid) ?? [];
      l.push({ trip: t, index });
      stationCalls.set(sid, l);
    });
  }
  return {
    version: 'test',
    importedAt: 0,
    validFrom: 20260101,
    validUntil: 20271231,
    routes: new Map([['R1', route]]),
    stops,
    trips,
    tripList,
    calendar,
    stationCalls,
    stations,
    maxTime: Math.max(...tripList.map((t) => t.end)),
  };
}
