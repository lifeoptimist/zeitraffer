/**
 * Lädt den Fahrplanauszug aus SQLite in das In-Memory-Modell. Typen und
 * Aufbau liegen in modelData.ts (ohne Node-Abhängigkeiten, auch im Browser).
 */
import { DatabaseSync } from '../util/sqlite.js';
import type { GeometryQuality, LineInfo, Mode } from '@dl/shared';
import type { LonLat } from '../geo/geo.js';
import type { CalendarRow } from './calendar.js';
import {
  type Model,
  type PatternPart,
  type Stop,
  type TripPart,
  assembleModel,
} from './modelData.js';

export type { Model, Pattern, Stop, Trip } from './modelData.js';
export { stationOf } from './modelData.js';

export function loadModel(dbFile: string): Model {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const meta = new Map(
      (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map(
        (r) => [r.key, r.value],
      ),
    );

    const routes: LineInfo[] = (
      db.prepare('SELECT * FROM routes ORDER BY sort').all() as Record<string, unknown>[]
    ).map((r) => ({
      id: String(r.route_id),
      name: String(r.name),
      mode: r.mode as Mode,
      color: String(r.color),
      textColor: String(r.text_color),
      sort: Number(r.sort),
    }));

    const stops: Stop[] = (
      db.prepare('SELECT * FROM stops').all() as Record<string, unknown>[]
    ).map((r) => ({
      id: String(r.stop_id),
      name: String(r.name),
      lat: Number(r.lat),
      lon: Number(r.lon),
      parent: r.parent ? String(r.parent) : null,
      platform: r.platform ? String(r.platform) : null,
    }));

    const calendar = new Map<string, CalendarRow>();
    for (const r of db.prepare('SELECT * FROM calendar').all() as Record<string, unknown>[]) {
      calendar.set(String(r.service_id), {
        days: String(r.days),
        start: Number(r.start_date),
        end: Number(r.end_date),
      });
    }
    const exceptions = new Map<string, Map<number, number>>();
    for (const r of db.prepare('SELECT * FROM calendar_dates').all() as Record<string, unknown>[]) {
      const sid = String(r.service_id);
      let m = exceptions.get(sid);
      if (!m) exceptions.set(sid, (m = new Map()));
      m.set(Number(r.date), Number(r.type));
    }

    const patterns: PatternPart[] = (
      db.prepare('SELECT * FROM patterns').all() as Record<string, unknown>[]
    ).map((r) => ({
      id: Number(r.pattern_id),
      routeId: String(r.route_id),
      stopIds: JSON.parse(String(r.stop_ids)) as string[],
      coords: JSON.parse(String(r.shape)) as LonLat[],
      stopDist: JSON.parse(String(r.stop_dist)) as number[],
      segExact: JSON.parse(String(r.seg_exact)) as number[],
      quality: r.quality as GeometryQuality,
    }));

    // Haltezeiten gebündelt laden (sortiert nach trip_id, seq durch PRIMARY KEY)
    const stRows = db
      .prepare(
        'SELECT trip_id, seq, arr, dep, pickup, dropoff FROM stop_times ORDER BY trip_id, seq',
      )
      .all() as {
      trip_id: string;
      seq: number;
      arr: number;
      dep: number;
      pickup: number;
      dropoff: number;
    }[];
    const byTrip = new Map<string, typeof stRows>();
    for (const r of stRows) {
      let l = byTrip.get(r.trip_id);
      if (!l) byTrip.set(r.trip_id, (l = []));
      l.push(r);
    }

    const trips: TripPart[] = [];
    for (const r of db.prepare('SELECT * FROM trips').all() as Record<string, unknown>[]) {
      const id = String(r.trip_id);
      const st = byTrip.get(id);
      if (!st) continue;
      trips.push({
        id,
        routeId: String(r.route_id),
        serviceId: String(r.service_id),
        patternId: Number(r.pattern_id),
        headsign: String(r.headsign),
        seqs: st.map((s) => s.seq),
        arr: st.map((s) => s.arr),
        dep: st.map((s) => s.dep),
        pickup: st.map((s) => s.pickup),
        dropoff: st.map((s) => s.dropoff),
      });
    }

    return assembleModel({
      version: meta.get('feed_version') || null,
      importedAt: Number(meta.get('imported_at') ?? 0),
      validFrom: Number(meta.get('valid_from') ?? 0),
      validUntil: Number(meta.get('valid_until') ?? 0),
      routes,
      stops,
      calendar,
      exceptions,
      patterns,
      trips,
    });
  } finally {
    db.close();
  }
}
