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
import { loadOsmRail } from './osm.js';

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
  const source = `${key(meta)}|${rvZip ? key(meta.rv) : '-'}`;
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
  await buildDatabaseAtomic({ nvZip: paths.zip(), rvZip }, ogc, osm, paths.db(), version);
  meta.builtFrom = source;
  await writeFile(paths.meta(), JSON.stringify(meta));
  return { rebuilt: true, message: 'Fahrplan neu aufgebaut' };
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
