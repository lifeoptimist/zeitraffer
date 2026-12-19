/**
 * Echtzeit-Proxy für die Browser-Version von Dresden Live.
 *
 * Der GTFS-RT-Feed von gtfs.de sendet keine CORS-Header, Browser dürfen ihn
 * daher nicht direkt laden. Dieser kleine Dienst holt den Feed, filtert ihn
 * (optional) auf die Fahrten des Dresdner Fahrplans und reicht ihn mit CORS
 * weiter. Läuft als Cloudflare Worker oder auf Deno Deploy (siehe README).
 *
 * Kein Schlüssel nötig. Lizenz der Daten: CC BY-SA 4.0 (gtfs.de) – die
 * Namensnennung zeigt die App an.
 */
import { filterFeed } from '../../server/src/rt/decode';

export interface Env {
  /** Quelle des Feeds */
  RT_URL?: string;
  /** Fahrt-IDs für den Filter, z. B. https://<name>.github.io/zeitraffer/data/trips.txt */
  TRIPS_URL?: string;
  /** "0" = nicht filtern (spart Rechenzeit, Antwort ist aber ~6 MB groß) */
  FILTER?: string;
  /** erlaubte Herkunft für CORS, Standard * */
  ALLOW_ORIGIN?: string;
}

const DEFAULT_RT = 'https://realtime.gtfs.de/realtime-free.pb';
const FEED_TTL = 20_000;
const TRIPS_TTL = 6 * 3600_000;

let feed: { at: number; etag: string; body: Uint8Array } | null = null;
let upstreamEtag: string | null = null;
let trips: { at: number; set: Set<string> } | null = null;

async function loadTrips(env: Env): Promise<Set<string> | null> {
  if (!env.TRIPS_URL || env.FILTER === '0') return null;
  if (trips && Date.now() - trips.at < TRIPS_TTL) return trips.set;
  try {
    const res = await fetch(env.TRIPS_URL);
    if (!res.ok) return trips?.set ?? null;
    const set = new Set((await res.text()).split('\n').filter(Boolean));
    trips = { at: Date.now(), set };
    return set;
  } catch {
    return trips?.set ?? null;
  }
}

async function refresh(env: Env): Promise<void> {
  if (feed && Date.now() - feed.at < FEED_TTL) return;
  const headers: Record<string, string> = {
    'User-Agent': 'DresdenLive-Proxy (privat, nicht-kommerziell)',
  };
  if (feed && upstreamEtag) headers['If-None-Match'] = upstreamEtag;
  const res = await fetch(env.RT_URL || DEFAULT_RT, { headers });
  if (res.status === 304 && feed) {
    feed.at = Date.now();
    return;
  }
  if (!res.ok) throw new Error(`Quelle: HTTP ${res.status}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  upstreamEtag = res.headers.get('ETag');
  const set = await loadTrips(env);
  const body = set ? filterFeed(raw, (id) => set.has(id)) : raw;
  // eigener ETag: Quelle + Filter
  const etag = `"${(upstreamEtag ?? String(Date.now())).replace(/"/g, '')}${set ? '-f' : ''}"`;
  feed = { at: Date.now(), etag, body };
}

export default {
  async fetch(req: Request, env: Env = {}): Promise<Response> {
    const cors: Record<string, string> = {
      'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
      'Access-Control-Allow-Headers': 'If-None-Match',
      'Access-Control-Expose-Headers': 'ETag',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return new Response('Nur GET', { status: 405, headers: cors });
    try {
      await refresh(env);
    } catch (err) {
      if (!feed)
        return new Response(err instanceof Error ? err.message : 'Fehler', {
          status: 502,
          headers: cors,
        });
    }
    const f = feed!;
    const headers = {
      ...cors,
      ETag: f.etag,
      'Cache-Control': 'public, max-age=15',
      'Content-Type': 'application/x-protobuf',
    };
    if (req.headers.get('If-None-Match') === f.etag)
      return new Response(null, { status: 304, headers });
    return new Response(f.body, { status: 200, headers });
  },
};
