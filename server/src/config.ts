import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository-Wurzel (gilt für src/ und für das gebündelte dist/) */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const env = process.env;

function num(name: string, fallback: number): number {
  const v = env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: num('PORT', 8787),
  host: env.HOST ?? '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR ?? path.join(ROOT, 'data')),
  /** Verzeichnis mit dem gebauten Frontend (optional, für Produktion/Docker) */
  webDir: env.WEB_DIR ? path.resolve(env.WEB_DIR) : null,
  timezone: 'Europe/Berlin',

  gtfsUrl: env.GTFS_URL ?? 'https://download.gtfs.de/germany/nv_free/latest.zip',
  /** Regionalverkehr (enthält die S-Bahn); leer = ohne S-Bahn */
  gtfsRvUrl: env.GTFS_RV_URL ?? 'https://download.gtfs.de/germany/rv_free/latest.zip',
  /** Verläufe für Straßenbahn/Bus zusätzlich aus OSM laden (OSM_LINES=0 schaltet ab) */
  osmLines: env.OSM_LINES !== '0',
  osmApi: env.OSM_API ?? 'https://api.openstreetmap.org/api/0.6',
  gtfsRtUrl: env.GTFS_RT_URL ?? 'https://realtime.gtfs.de/realtime-free.pb',
  ogcBase: env.OGC_BASE ?? 'https://kommisdd.dresden.de/net4/public/ogcapi',
  tlmsUrl: env.TLMS_URL ?? 'wss://socket.tlm.solutions',

  /** GTFS-RT ist ~15 MB groß: nicht öfter als alle 30 s abfragen. */
  rtIntervalMs: Math.max(30_000, num('RT_INTERVAL_MS', 30_000)),
  /** Ab diesem Alter gilt Echtzeit als veraltet. */
  rtStaleMs: num('RT_STALE_MS', 4 * 60_000),
  /** Uhrzeit (lokal) der täglichen Fahrplanprüfung */
  scheduleRefreshHour: num('SCHEDULE_REFRESH_HOUR', 4),
  /** OGC-Geometrie höchstens so oft neu laden */
  ogcMaxAgeMs: num('OGC_MAX_AGE_DAYS', 7) * 86_400_000,

  /** Live-Snapshot-Takt und Track-Länge */
  snapshotIntervalMs: num('SNAPSHOT_INTERVAL_MS', 5_000),
  trackStepMs: 1_000,
  trackHorizonMs: 12_000,

  tlmsEnabledByDefault: env.TLMS_ENABLED === '1',
} as const;

export type Config = typeof config;
