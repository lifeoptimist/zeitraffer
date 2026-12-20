/**
 * Hält den Fahrplanauszug aktuell: täglich bedingter Download (ETag), nur bei
 * Änderung neu bauen. Der laufende Server lädt danach den neuen Auszug.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { localParts } from '../core/time.js';
import { type Validators, downloadFile, errMsg } from '../util/http.js';
import { log } from '../util/log.js';
import { buildDatabaseAtomic } from './build.js';
import { loadOgcLines } from './ogc.js';
import { type LineSample, loadOsmLines, loadOsmRail } from './osm.js';
import { DatabaseSync } from '../util/sqlite.js';

/**
 * Version der Aufbau-Logik. Erhöhen, wenn sich ändert, wie Verläufe oder
 * Tabellen entstehen: Dann wird auch bei unverändertem Fahrplan neu gebaut
 * (sonst behält z. B. der nächtliche Pages-Lauf eine alte Datenbank).
 */
export const BUILD_LOGIC = 2;

export const paths = {
  zip: () => path.join(config.dataDir, 'gtfs.zip'),
  rvZip: () => path.join(config.dataDir, 'gtfs-rv.zip'),
  db: () => path.join(config.dataDir, 'dvb.sqlite'),
  meta: () => path.join(config.dataDir, 'gtfs-meta.json'),
};

interface DownloadMeta extends Validators {
  checkedAt?: number;
  builtFrom?: string | null; // Kennung der Archive, aus denen die DB gebaut wurde
  /** Validatoren des Regionalverkehrs-Archivs (S-Bahn) */
  rv?: Validators;
}

async function readMeta(): Promise<DownloadMeta> {
  try {
    return JSON.parse(await readFile(paths.meta(), 'utf8')) as DownloadMeta;
  } catch {
    return {};
  }
}

export interface UpdateResult {
  rebuilt: boolean;
  message: string;
}

let running: Promise<UpdateResult> | null = null;

/** Prüft auf neue Daten und baut bei Bedarf. Parallele Aufrufe teilen sich einen Lauf. */
export function updateSchedule(opts: { force?: boolean } = {}): Promise<UpdateResult> {
  if (!running) {
    running = doUpdate(opts).finally(() => {
      running = null;
    });
  }
  return running;
}

async function doUpdate({ force = false }: { force?: boolean }): Promise<UpdateResult> {
  await mkdir(config.dataDir, { recursive: true });
  const meta = await readMeta();
  const haveZip = existsSync(paths.zip());
  const haveDb = existsSync(paths.db());

  let changed = false;
  try {
    log.info('Prüfe GTFS-Archiv auf Änderungen …');
    const res = await downloadFile(config.gtfsUrl, paths.zip(), haveZip ? meta : undefined);
    changed = !res.notModified;
    Object.assign(meta, res.validators, { checkedAt: Date.now() });
    log.info(changed ? 'Neues GTFS-Archiv geladen' : 'GTFS-Archiv unverändert (304)');
  } catch (err) {
    log.warn(`GTFS-Download fehlgeschlagen: ${errMsg(err)}`);
    if (!haveZip) return { rebuilt: false, message: `Fahrplan nicht verfügbar: ${errMsg(err)}` };
  }

  // Regionalverkehr (S-Bahn): klein, optional – ohne ihn fehlt nur die S-Bahn
  let rvZip: string | null = null;
  if (config.gtfsRvUrl) {
    const haveRv = existsSync(paths.rvZip());
    try {
      const res = await downloadFile(config.gtfsRvUrl, paths.rvZip(), haveRv ? meta.rv : undefined);
      if (!res.notModified) log.info('Neues Regionalverkehrs-Archiv (S-Bahn) geladen');
      meta.rv = res.validators;
      rvZip = paths.rvZip();
    } catch (err) {
      log.warn(`S-Bahn-Fahrplan nicht geladen: ${errMsg(err)}`);
      if (haveRv) rvZip = paths.rvZip();
    }
  }

  const key = (v: Validators | undefined) => v?.etag ?? v?.lastModified ?? '';
  // Verläufe aus OSM (Straßenbahn/Bus): Halte der Linien aus dem vorhandenen Auszug
  let osmLines = config.osmLines && haveDb ? await loadOsmLines(lineSamples(paths.db())) : null;
  const sourceOf = () =>
    `v${BUILD_LOGIC}|${key(meta)}|${rvZip ? key(meta.rv) : '-'}|${osmLines?.fetchedAt ?? '-'}`;
  const source = sourceOf();
  const needsBuild = force || changed || !haveDb || meta.builtFrom !== source;
  if (!needsBuild) {
    await writeFile(paths.meta(), JSON.stringify(meta));
    return { rebuilt: false, message: 'Fahrplan aktuell' };
  }

  const ogc = await loadOgcLines();
  const osm = rvZip ? await loadOsmRail() : null;
  const version = meta.lastModified
    ? `Stand ${new Date(meta.lastModified).toISOString().slice(0, 10)}`
    : null;
  await buildDatabaseAtomic({ nvZip: paths.zip(), rvZip }, ogc, osm, paths.db(), version, osmLines);
  // Erster Aufbau: jetzt sind die Halte bekannt → OSM-Verläufe holen und noch einmal bauen
  if (config.osmLines && !osmLines) {
    osmLines = await loadOsmLines(lineSamples(paths.db()));
    if (osmLines)
      await buildDatabaseAtomic(
        { nvZip: paths.zip(), rvZip },
        ogc,
        osm,
        paths.db(),
        version,
        osmLines,
      );
  }
  meta.builtFrom = sourceOf();
  await writeFile(paths.meta(), JSON.stringify(meta));
  return { rebuilt: true, message: 'Fahrplan neu aufgebaut' };
}

/** Je Straßenbahn-/Buslinie einige Halte entlang der längsten Fahrtvariante */
export function lineSamples(dbFile: string): LineSample[] {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const stops = new Map<string, [number, number]>();
    for (const r of db.prepare('SELECT stop_id, lon, lat FROM stops').all() as {
      stop_id: string;
      lon: number;
      lat: number;
    }[])
      stops.set(r.stop_id, [r.lon, r.lat]);
    const routes = db
      .prepare("SELECT route_id, name, mode FROM routes WHERE mode IN ('tram', 'bus')")
      .all() as { route_id: string; name: string; mode: 'tram' | 'bus' }[];
    const pats = db.prepare('SELECT route_id, stop_ids FROM patterns').all() as {
      route_id: string;
      stop_ids: string;
    }[];
    const out: LineSample[] = [];
    for (const r of routes) {
      let longest: string[] = [];
      for (const p of pats) {
        if (p.route_id !== r.route_id) continue;
        const ids = JSON.parse(p.stop_ids) as string[];
        if (ids.length > longest.length) longest = ids;
      }
      if (longest.length < 2) continue;
      const pick = [0.5, 0.2, 0.8, 0.35, 0.65].map(
        (f) => longest[Math.floor(f * (longest.length - 1))]!,
      );
      out.push({
        name: r.name,
        mode: r.mode,
        stops: pick.map((id) => stops.get(id)).filter((p): p is [number, number] => !!p),
      });
    }
    return out;
  } finally {
    db.close();
  }
}

/** Plant die tägliche Prüfung zur konfigurierten Stunde (Ortszeit). */
export function scheduleDaily(onRebuilt: () => void): NodeJS.Timeout {
  let lastRunDay = -1;
  const tick = async () => {
    const p = localParts(Date.now(), config.timezone);
    if (p.hour === config.scheduleRefreshHour && p.day !== lastRunDay) {
      lastRunDay = p.day;
      try {
        const r = await updateSchedule();
        log.info(`Tägliche Fahrplanprüfung: ${r.message}`);
        if (r.rebuilt) onRebuilt();
      } catch (err) {
        log.error(`Tägliche Fahrplanprüfung fehlgeschlagen: ${errMsg(err)}`);
      }
    }
  };
  return setInterval(() => void tick(), 5 * 60_000);
}
