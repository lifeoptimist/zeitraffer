/**
 * Baut aus den deutschlandweiten GTFS-Archiven (Nahverkehr + Regionalverkehr)
 * einen kleinen Auszug in SQLite: DVB-Straßenbahn und -Stadtbus sowie die
 * Dresdner S-Bahn.
 * stop_times.txt (~1,5 GB) wird zeilenweise gestreamt und sofort gefiltert.
 */
import { rename, rm } from 'node:fs/promises';
import { DatabaseSync } from '../util/sqlite.js';
import { parse } from 'csv-parse/sync';
import type { Mode } from '@dl/shared';
import { type XY, toLonLat, toXY } from '../geo/geo.js';
import { Network } from '../geo/network.js';
import {
  buildPatternShape,
  chainRouters,
  multiNetworkRouter,
  networkRouter,
} from '../geo/patternShape.js';
import { parseGtfsTime } from '../core/time.js';
import { log } from '../util/log.js';
import {
  type RouteRow,
  VVO_AGENCY_NAME,
  displayStopName,
  dvbMode,
  lineColor,
  lineSort,
  textColorFor,
} from './dvb.js';
import { type OgcLines, platformMatcher } from '../geo/cityNet.js';
import { type OsmLines, type OsmRail, TRACKS_LINE, sbahnRef } from '../geo/osmRail.js';
import { ZipReader } from './zip.js';

type Row = Record<string, string>;

function csv(text: string): Row[] {
  return parse(text, { columns: true, skip_empty_lines: true, relax_column_count: true }) as Row[];
}

function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  return (parse(line, { relax_column_count: true }) as string[][])[0] ?? [];
}

export const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE routes(route_id TEXT PRIMARY KEY, name TEXT, mode TEXT, color TEXT, text_color TEXT, sort REAL);
CREATE TABLE stops(stop_id TEXT PRIMARY KEY, name TEXT, lat REAL, lon REAL, parent TEXT, platform TEXT);
CREATE TABLE calendar(service_id TEXT PRIMARY KEY, days TEXT, start_date INTEGER, end_date INTEGER);
CREATE TABLE calendar_dates(service_id TEXT, date INTEGER, type INTEGER);
CREATE TABLE patterns(pattern_id INTEGER PRIMARY KEY, route_id TEXT, stop_ids TEXT, shape TEXT, stop_dist TEXT, seg_exact TEXT, quality TEXT);
CREATE TABLE trips(trip_id TEXT PRIMARY KEY, route_id TEXT, service_id TEXT, pattern_id INTEGER, headsign TEXT);
CREATE TABLE stop_times(trip_id TEXT, seq INTEGER, stop_id TEXT, arr INTEGER, dep INTEGER, pickup INTEGER, dropoff INTEGER, PRIMARY KEY(trip_id, seq)) WITHOUT ROWID;
CREATE INDEX calendar_dates_sid ON calendar_dates(service_id);
`;

export interface BuildStats {
  routes: number;
  trips: number;
  stopTimes: number;
  stops: number;
  patterns: number;
  quality: Record<string, number>;
  seconds: number;
}

interface StopTimeRow {
  seq: number;
  stop: string;
  arr: number;
  dep: number;
  pickup: number;
  dropoff: number;
}

type Kind = 'dvb' | 'sbahn';

interface FeedData {
  routes: Map<string, { name: string; mode: Mode }>;
  trips: Map<string, { route: string; service: string }>;
  stopTimes: Map<string, StopTimeRow[]>;
  allStops: Map<string, Row>;
  calendar: Row[];
  calendarDates: Row[];
  kept: number;
}

/** Halt der S-Bahn-Fahrten, über den wir die Dresdner Linien erkennen */
const SBAHN_ANCHOR = /^Dresden (Hbf|Hauptbahnhof)$/;

/**
 * Liest ein GTFS-Archiv und behält nur die gewünschten Linien:
 * 'dvb' = Straßenbahn und Stadtbus der DVB, 'sbahn' = S1/S2/S3/S8 über Dresden Hbf.
 * Kalender-IDs der S-Bahn bekommen ein Präfix, weil sie im Regionalverkehrs-
 * Archiv etwas anderes bedeuten als im Nahverkehrs-Archiv. Haltestellen-IDs
 * sind in beiden Archiven gleich, Fahrt-IDs überschneiden sich nicht.
 */
async function readFeed(zip: ZipReader, kind: Kind): Promise<FeedData> {
  const servicePrefix = kind === 'sbahn' ? 'rv:' : '';
  // --- Agency & Routen ---
  const routeOf = new Map<string, string>(); // route_id im Archiv → unsere Linien-ID
  const routes = new Map<string, { name: string; mode: Mode }>();
  const rows = csv(await zip.text('routes.txt')) as unknown as RouteRow[];
  if (kind === 'dvb') {
    const agencies = csv(await zip.text('agency.txt'));
    const vvoIds = new Set(
      agencies.filter((a) => a.agency_name?.trim() === VVO_AGENCY_NAME).map((a) => a.agency_id!),
    );
    if (!vvoIds.size) throw new Error(`Agency "${VVO_AGENCY_NAME}" nicht im Feed gefunden`);
    for (const r of rows) {
      const mode = dvbMode(r, vvoIds);
      if (!mode) continue;
      routeOf.set(r.route_id, r.route_id);
      routes.set(r.route_id, { name: r.route_short_name.trim(), mode });
    }
  } else {
    for (const r of rows) {
      const line = sbahnRef(r.route_short_name);
      const type = Number(r.route_type);
      if (!line || !(type === 2 || (type >= 100 && type < 200))) continue;
      // Dieselbe Linie kommt unter mehreren route_ids vor → eine Linie je Name
      routeOf.set(r.route_id, `sbahn-${line}`);
      routes.set(`sbahn-${line}`, { name: line, mode: 'sbahn' });
    }
  }

  // --- Fahrten ---
  const trips = new Map<string, { route: string; service: string }>();
  for (const t of csv(await zip.text('trips.txt'))) {
    const route = routeOf.get(t.route_id!);
    if (route) trips.set(t.trip_id!, { route, service: servicePrefix + t.service_id! });
  }

  // --- Haltezeiten (Stream) ---
  const stopTimes = new Map<string, StopTimeRow[]>();
  let header: string[] | null = null;
  let idx = { trip: 0, arr: 1, dep: 2, stop: 3, seq: 4, pickup: -1, dropoff: -1 };
  let total = 0;
  let kept = 0;
  for await (const line of zip.lines('stop_times.txt')) {
    if (!header) {
      header = splitCsvLine(line);
      const f = (n: string) => header!.indexOf(n);
      idx = {
        trip: f('trip_id'),
        arr: f('arrival_time'),
        dep: f('departure_time'),
        stop: f('stop_id'),
        seq: f('stop_sequence'),
        pickup: f('pickup_type'),
        dropoff: f('drop_off_type'),
      };
      continue;
    }
    total++;
    // Schnellfilter: trip_id steht vorn
    const comma = line.indexOf(',');
    const tripGuess = idx.trip === 0 ? line.slice(0, comma).replace(/"/g, '') : null;
    if (tripGuess !== null && !trips.has(tripGuess)) continue;
    const c = splitCsvLine(line);
    const tripId = c[idx.trip]!;
    if (!trips.has(tripId)) continue;
    const arr = parseGtfsTime(c[idx.arr] ?? '');
    const dep = parseGtfsTime(c[idx.dep] ?? '');
    if (arr === null && dep === null) continue; // Zeitpunkte ohne Zeit (timepoint=0) überspringen
    let list = stopTimes.get(tripId);
    if (!list) stopTimes.set(tripId, (list = []));
    list.push({
      seq: Number(c[idx.seq]),
      stop: c[idx.stop]!,
      arr: (arr ?? dep)!,
      dep: (dep ?? arr)!,
      pickup: idx.pickup >= 0 ? Number(c[idx.pickup] || 0) : 0,
      dropoff: idx.dropoff >= 0 ? Number(c[idx.dropoff] || 0) : 0,
    });
    kept++;
  }

  // --- Haltestellen ---
  const allStops = new Map<string, Row>();
  for (const s of csv(await zip.text('stops.txt'))) allStops.set(s.stop_id!, s);

  if (kind === 'sbahn') {
    // Nur Fahrten, die Dresden Hbf berühren (S1 usw. gibt es auch in anderen Städten)
    const isAnchor = (id: string) => {
      const s = allStops.get(id);
      const parent = s?.parent_station ? allStops.get(s.parent_station) : undefined;
      return (
        SBAHN_ANCHOR.test(s?.stop_name?.trim() ?? '') ||
        SBAHN_ANCHOR.test(parent?.stop_name?.trim() ?? '')
      );
    };
    for (const [tripId, list] of stopTimes) {
      if (!list.some((st) => isAnchor(st.stop))) {
        kept -= list.length;
        stopTimes.delete(tripId);
        trips.delete(tripId);
      }
    }
    for (const id of trips.keys()) if (!stopTimes.has(id)) trips.delete(id);
  }
  log.info(
    `${kind === 'dvb' ? 'DVB' : 'S-Bahn'}: ${routes.size} Linien, ${stopTimes.size} Fahrten, ${kept} von ${total} Haltezeiten`,
  );

  // --- Kalender ---
  const services = new Set([...trips.values()].map((t) => t.service));
  const prefixed = (r: Row): Row => ({ ...r, service_id: servicePrefix + r.service_id! });
  const calendar = (zip.has('calendar.txt') ? csv(await zip.text('calendar.txt')) : [])
    .map(prefixed)
    .filter((c) => services.has(c.service_id!));
  const calendarDates = (
    zip.has('calendar_dates.txt') ? csv(await zip.text('calendar_dates.txt')) : []
  )
    .map(prefixed)
    .filter((c) => services.has(c.service_id!));
  return { routes, trips, stopTimes, allStops, calendar, calendarDates, kept };
}

export interface BuildSources {
  /** Nahverkehrs-Archiv (Straßenbahn, Bus) */
  nvZip: string;
  /** Regionalverkehrs-Archiv (S-Bahn); null = ohne S-Bahn */
  rvZip: string | null;
}

export async function buildDatabase(
  src: BuildSources,
  ogc: OgcLines | null,
  osm: OsmRail | null,
  outFile: string,
  feedVersion: string | null,
  osmLines: OsmLines | null = null,
): Promise<BuildStats> {
  const t0 = Date.now();
  const feeds: { kind: Kind; data: FeedData }[] = [];
  for (const [kind, file] of [
    ['dvb', src.nvZip],
    ['sbahn', src.rvZip],
  ] as const) {
    if (!file) continue;
    const zip = await ZipReader.open(file);
    try {
      feeds.push({ kind, data: await readFeed(zip, kind) });
    } finally {
      zip.close();
    }
  }
  {
    // --- Zusammenführen ---
    const routes = new Map<string, { name: string; mode: Mode }>();
    const trips = new Map<string, { route: string; service: string }>();
    const stopTimes = new Map<string, StopTimeRow[]>();
    const allStops = new Map<string, Row>();
    const calendar: Row[] = [];
    const calendarDates: Row[] = [];
    let kept = 0;
    /** Halte der DVB-Linien (dort ohne „Dresden“-Präfix anzeigen) */
    const dvbStops = new Set<string>();
    for (const { kind, data } of feeds) {
      for (const [k, v] of data.routes) routes.set(k, v);
      for (const [k, v] of data.trips) trips.set(k, v);
      for (const [k, v] of data.stopTimes) stopTimes.set(k, v);
      for (const [k, v] of data.allStops) if (!allStops.has(k)) allStops.set(k, v);
      calendar.push(...data.calendar);
      calendarDates.push(...data.calendarDates);
      kept += data.kept;
      if (kind === 'dvb')
        for (const list of data.stopTimes.values())
          for (const st of list) {
            dvbStops.add(st.stop);
            const p = data.allStops.get(st.stop)?.parent_station;
            if (p) dvbStops.add(p);
          }
    }
    const stopName = (id: string) => {
      const raw = allStops.get(id)?.stop_name?.trim() ?? '';
      return dvbStops.has(id) ? displayStopName(raw) : raw;
    };

    const usedStops = new Set<string>();
    for (const list of stopTimes.values()) for (const s of list) usedStops.add(s.stop);
    const keepStops = new Set(usedStops);
    for (const id of usedStops) {
      const p = allStops.get(id)?.parent_station;
      if (p) keepStops.add(p);
    }
    const services = new Set([...trips.values()].map((t) => t.service));

    // --- Netz & Fahrtvarianten ---
    const nets: Record<Mode, Network | null> = { tram: null, bus: null, sbahn: null };
    // S-Bahn: je OSM-Relation (Linie + Richtung) ein eigenes Gleisnetz
    const railNets = new Map<string, Network[]>();
    if (osm?.lines.length) {
      for (const f of osm.lines) {
        const l = railNets.get(f.line) ?? [];
        l.push(new Network([f], { snap: 1, joinDangling: 30 }));
        railNets.set(f.line, l);
      }
      log.info(`Gleisnetz S-Bahn (OSM): ${osm.lines.length} Linienverläufe`);
    } else if (src.rvZip) {
      log.warn('Keine OSM-Gleise verfügbar – S-Bahn als Luftlinie');
    }
    // Streckengleise als Ersatz für Lücken in den Linienrelationen
    const trackNets = (osm?.tracks ?? []).map(
      (f) => new Network([f], { snap: 1, joinDangling: 30 }),
    );
    // Straßenbahn/Bus: OSM-Relationen füllen Lücken im Netz der Stadt
    const streetNets = new Map<string, Network[]>();
    for (const f of osmLines?.lines ?? []) {
      const l = streetNets.get(f.line) ?? [];
      l.push(new Network([f], { snap: 1, joinDangling: 30 }));
      streetNets.set(f.line, l);
    }
    if (osmLines?.lines.length)
      log.info(`Linienverläufe Straßenbahn/Bus (OSM): ${osmLines.lines.length} Relationen`);
    if (ogc) {
      nets.tram = new Network(ogc.tram);
      nets.bus = new Network([...ogc.bus, ...ogc.tram]);
      log.info(`Netzgraph: Tram ${nets.tram.edgeCount} Kanten, Bus ${nets.bus.edgeCount} Kanten`);
    } else {
      log.warn('Keine OGC-Geometrie verfügbar – alle Strecken als Luftlinie');
    }
    const stopXY = (id: string): XY => {
      const s = allStops.get(id);
      return toXY([Number(s?.stop_lon), Number(s?.stop_lat)]);
    };

    const patternIds = new Map<string, number>();
    const patternRows: {
      id: number;
      route: string;
      stops: string[];
    }[] = [];
    const tripPattern = new Map<string, number>();
    for (const [tripId, list] of stopTimes) {
      list.sort((a, b) => a.seq - b.seq);
      const route = trips.get(tripId)!.route;
      const key = `${route}|${list.map((s) => s.stop).join(',')}`;
      let pid = patternIds.get(key);
      if (pid === undefined) {
        pid = patternRows.length;
        patternIds.set(key, pid);
        patternRows.push({ id: pid, route, stops: list.map((s) => s.stop) });
      }
      tripPattern.set(tripId, pid);
    }

    // --- Schreiben ---
    await rm(outFile, { force: true });
    const db = new DatabaseSync(outFile);
    db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;');
    db.exec(SCHEMA);
    db.exec('BEGIN');

    const meta = db.prepare('INSERT INTO meta VALUES (?, ?)');
    const validDates = calendar.filter((c) => services.has(c.service_id!));
    const minDate = validDates.reduce(
      (m, c) => (c.start_date! < m ? c.start_date! : m),
      '99999999',
    );
    const maxDate = validDates.reduce((m, c) => (c.end_date! > m ? c.end_date! : m), '00000000');
    meta.run('feed_version', feedVersion ?? '');
    meta.run('imported_at', String(Date.now()));
    meta.run('valid_from', minDate);
    meta.run('valid_until', maxDate);
    meta.run('ogc_fetched_at', String(ogc?.fetchedAt ?? ''));
    meta.run('osm_fetched_at', String(osm?.fetchedAt ?? ''));
    meta.run('osm_lines_fetched_at', String(osmLines?.fetchedAt ?? ''));

    const insRoute = db.prepare('INSERT INTO routes VALUES (?, ?, ?, ?, ?, ?)');
    for (const [id, { name, mode }] of routes) {
      const color = lineColor(name, mode);
      insRoute.run(id, name, mode, color, textColorFor(color), lineSort(name, mode));
    }

    const insStop = db.prepare('INSERT INTO stops VALUES (?, ?, ?, ?, ?, ?)');
    const matchPlatform = platformMatcher(ogc?.platforms ?? []);
    let matched = 0;
    for (const id of keepStops) {
      const s = allStops.get(id);
      if (!s) continue;
      const name = stopName(id);
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      const platform = s.parent_station && dvbStops.has(id) ? matchPlatform(name, lon, lat) : null;
      if (platform) matched++;
      insStop.run(id, name, lat, lon, s.parent_station || null, platform);
    }
    log.info(`Steige zugeordnet: ${matched} von ${usedStops.size}`);

    const insCal = db.prepare('INSERT INTO calendar VALUES (?, ?, ?, ?)');
    for (const c of calendar) {
      if (!services.has(c.service_id!)) continue;
      const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
        .map((d) => (c[d] === '1' ? '1' : '0'))
        .join('');
      insCal.run(c.service_id!, days, Number(c.start_date), Number(c.end_date));
    }
    const insCd = db.prepare('INSERT INTO calendar_dates VALUES (?, ?, ?)');
    for (const c of calendarDates) {
      if (services.has(c.service_id!))
        insCd.run(c.service_id!, Number(c.date), Number(c.exception_type));
    }

    const quality: Record<string, number> = {};
    const insPattern = db.prepare('INSERT INTO patterns VALUES (?, ?, ?, ?, ?, ?, ?)');
    const cache = new Map<string, XY[] | null>();
    for (const p of patternRows) {
      const r = routes.get(p.route)!;
      const router =
        r.mode === 'sbahn'
          ? chainRouters(
              multiNetworkRouter(railNets.get(r.name) ?? [], r.name, cache, 150),
              multiNetworkRouter(trackNets, TRACKS_LINE, cache, 200),
            )
          : chainRouters(
              networkRouter(nets[r.mode], r.name, cache),
              multiNetworkRouter(streetNets.get(r.name) ?? [], r.name, cache),
            );
      const shape = buildPatternShape(p.stops.map(stopXY), router);
      quality[shape.quality] = (quality[shape.quality] ?? 0) + 1;
      const coords = shape.points.map((xy) => {
        const [lon, lat] = toLonLat(xy);
        return [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
      });
      insPattern.run(
        p.id,
        p.route,
        JSON.stringify(p.stops),
        JSON.stringify(coords),
        JSON.stringify(shape.stopDist.map((d) => Math.round(d * 10) / 10)),
        JSON.stringify(shape.segExact.map((b) => (b ? 1 : 0))),
        shape.quality,
      );
    }

    const insTrip = db.prepare('INSERT INTO trips VALUES (?, ?, ?, ?, ?)');
    const insSt = db.prepare('INSERT INTO stop_times VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [tripId, list] of stopTimes) {
      const t = trips.get(tripId)!;
      const last = list[list.length - 1]!;
      const headsign = stopName(last.stop);
      insTrip.run(tripId, t.route, t.service, tripPattern.get(tripId)!, headsign);
      for (const s of list) insSt.run(tripId, s.seq, s.stop, s.arr, s.dep, s.pickup, s.dropoff);
    }
    db.exec('COMMIT');
    db.exec('VACUUM');
    db.close();

    const stats: BuildStats = {
      routes: routes.size,
      trips: stopTimes.size,
      stopTimes: kept,
      stops: keepStops.size,
      patterns: patternRows.length,
      quality,
      seconds: Math.round((Date.now() - t0) / 1000),
    };
    log.info('Import fertig', stats);
    return stats;
  }
}

/** Baut in eine temporäre Datei und tauscht dann atomar aus. */
export async function buildDatabaseAtomic(
  src: BuildSources,
  ogc: OgcLines | null,
  osm: OsmRail | null,
  dbFile: string,
  feedVersion: string | null,
  osmLines: OsmLines | null = null,
): Promise<BuildStats> {
  const tmp = `${dbFile}.tmp`;
  const stats = await buildDatabase(src, ogc, osm, tmp, feedVersion, osmLines);
  await rename(tmp, dbFile);
  return stats;
}

export { platformMatcher } from '../geo/cityNet.js';
