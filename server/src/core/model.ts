/**
 * In-Memory-Modell des Fahrplanauszugs. Wird beim Start und nach jedem
 * Import aus SQLite geladen; alle Abfragen laufen danach ohne Datenbank.
 */
import { DatabaseSync } from '../util/sqlite.js';
import type { GeometryQuality, LineInfo, Mode, StopInfo } from '@dl/shared';
import { type LonLat, Polyline, toXY } from '../geo/geo.js';
import { ServiceCalendar, type CalendarRow } from './calendar.js';
import { DEFAULT_DWELL, type EffectiveTimes, applyDwell, smoothTimes } from './trip.js';

export interface Pattern {
  id: number;
  routeId: string;
  stopIds: string[];
  line: Polyline;
  coords: LonLat[];
  stopDist: Float64Array;
  segExact: Uint8Array;
  quality: GeometryQuality;
}

export interface Trip {
  id: string;
  routeId: string;
  serviceId: string;
  pattern: Pattern;
  headsign: string;
  seqs: Int32Array;
  /** Fahrplanzeiten (s) */
  arr: Int32Array;
  dep: Int32Array;
  pickup: Uint8Array;
  dropoff: Uint8Array;
  /** geglättete Zeiten mit Mindesthaltezeiten */
  eff: EffectiveTimes;
  start: number;
  end: number;
}

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  parent: string | null;
  /** Steig laut Haltestellenkataster der Stadt, falls zuordenbar */
  platform: string | null;
}

export interface Model {
  version: string | null;
  importedAt: number;
  validFrom: number;
  validUntil: number;
  routes: Map<string, LineInfo>;
  stops: Map<string, Stop>;
  trips: Map<string, Trip>;
  tripList: Trip[];
  calendar: ServiceCalendar;
  /** Station (parent oder Steig) → Liste [Fahrt, Index des Halts] */
  stationCalls: Map<string, { trip: Trip; index: number }[]>;
  stations: StopInfo[];
  /** größte GTFS-Zeit, bestimmt wie viele Vortage geprüft werden müssen */
  maxTime: number;
}

/** Station eines Steigs (Elternhaltestelle, falls vorhanden) */
export function stationOf(model: Pick<Model, 'stops'>, stopId: string): string {
  return model.stops.get(stopId)?.parent ?? stopId;
}

export function loadModel(dbFile: string): Model {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const meta = new Map(
      (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map(
        (r) => [r.key, r.value],
      ),
    );

    const routes = new Map<string, LineInfo>();
    for (const r of db.prepare('SELECT * FROM routes ORDER BY sort').all() as Record<
      string,
      unknown
    >[]) {
      routes.set(String(r.route_id), {
        id: String(r.route_id),
        name: String(r.name),
        mode: r.mode as Mode,
        color: String(r.color),
        textColor: String(r.text_color),
        sort: Number(r.sort),
      });
    }

    const stops = new Map<string, Stop>();
    for (const r of db.prepare('SELECT * FROM stops').all() as Record<string, unknown>[]) {
      stops.set(String(r.stop_id), {
        id: String(r.stop_id),
        name: String(r.name),
        lat: Number(r.lat),
        lon: Number(r.lon),
        parent: r.parent ? String(r.parent) : null,
        platform: r.platform ? String(r.platform) : null,
      });
    }

    const calRows = new Map<string, CalendarRow>();
    for (const r of db.prepare('SELECT * FROM calendar').all() as Record<string, unknown>[]) {
      calRows.set(String(r.service_id), {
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

    const patterns = new Map<number, Pattern>();
    for (const r of db.prepare('SELECT * FROM patterns').all() as Record<string, unknown>[]) {
      const coords = JSON.parse(String(r.shape)) as LonLat[];
      patterns.set(Number(r.pattern_id), {
        id: Number(r.pattern_id),
        routeId: String(r.route_id),
        stopIds: JSON.parse(String(r.stop_ids)) as string[],
        coords,
        line: new Polyline(coords.map(toXY)),
        stopDist: Float64Array.from(JSON.parse(String(r.stop_dist)) as number[]),
        segExact: Uint8Array.from(JSON.parse(String(r.seg_exact)) as number[]),
        quality: r.quality as GeometryQuality,
      });
    }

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

    const trips = new Map<string, Trip>();
    let maxTime = 0;
    for (const r of db.prepare('SELECT * FROM trips').all() as Record<string, unknown>[]) {
      const id = String(r.trip_id);
      const pattern = patterns.get(Number(r.pattern_id));
      const st = byTrip.get(id);
      const route = routes.get(String(r.route_id));
      if (!pattern || !st || !route || st.length !== pattern.stopIds.length) continue;
      const arr = Int32Array.from(st.map((s) => s.arr));
      const dep = Int32Array.from(st.map((s) => s.dep));
      const eff = applyDwell(
        smoothTimes({ arr, dep, dist: pattern.stopDist }),
        DEFAULT_DWELL[route.mode],
      );
      const trip: Trip = {
        id,
        routeId: route.id,
        serviceId: String(r.service_id),
        pattern,
        headsign: String(r.headsign),
        seqs: Int32Array.from(st.map((s) => s.seq)),
        arr,
        dep,
        pickup: Uint8Array.from(st.map((s) => s.pickup)),
        dropoff: Uint8Array.from(st.map((s) => s.dropoff)),
        eff,
        start: Math.min(arr[0]!, dep[0]!),
        end: Math.max(arr[arr.length - 1]!, dep[dep.length - 1]!),
      };
      maxTime = Math.max(maxTime, trip.end);
      trips.set(id, trip);
    }

    // Stationen und Halte je Station
    const stationCalls = new Map<string, { trip: Trip; index: number }[]>();
    const stationLines = new Map<string, Set<string>>();
    for (const trip of trips.values()) {
      trip.pattern.stopIds.forEach((sid, index) => {
        const st = stops.get(sid)?.parent ?? sid;
        let l = stationCalls.get(st);
        if (!l) stationCalls.set(st, (l = []));
        l.push({ trip, index });
        let ls = stationLines.get(st);
        if (!ls) stationLines.set(st, (ls = new Set()));
        ls.add(trip.routeId);
      });
    }
    const stations: StopInfo[] = [];
    for (const [id, lineSet] of stationLines) {
      const s = stops.get(id);
      if (!s) continue;
      // Koordinate: Mittel der Steige, falls die Station selbst keine sinnvolle hat
      let lat = s.lat;
      let lon = s.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
        const plats = [...stops.values()].filter((p) => p.parent === id);
        lat = plats.reduce((a, p) => a + p.lat, 0) / plats.length;
        lon = plats.reduce((a, p) => a + p.lon, 0) / plats.length;
      }
      const lines = [...lineSet].sort(
        (a, b) => (routes.get(a)?.sort ?? 0) - (routes.get(b)?.sort ?? 0),
      );
      const modes = [...new Set(lines.map((l) => routes.get(l)!.mode))];
      stations.push({ id, name: s.name, lat, lon, lines, modes });
    }
    stations.sort((a, b) => a.name.localeCompare(b.name, 'de'));

    return {
      version: meta.get('feed_version') || null,
      importedAt: Number(meta.get('imported_at') ?? 0),
      validFrom: Number(meta.get('valid_from') ?? 0),
      validUntil: Number(meta.get('valid_until') ?? 0),
      routes,
      stops,
      trips,
      tripList: [...trips.values()],
      calendar: new ServiceCalendar(calRows, exceptions),
      stationCalls,
      stations,
      maxTime,
    };
  } finally {
    db.close();
  }
}
