/**
 * Liniennetz und Steige direkt bei der Landeshauptstadt Dresden abrufen
 * (OGC API, erlaubt CORS). Zwischengespeichert für 7 Tage im Cache Storage,
 * bei Fehlern wird auch ein älterer Stand genutzt.
 */
import {
  type FeatureCollection,
  LAYERS,
  OGC_BASE,
  type OgcLines,
  PLATFORM_LAYER,
  parseLineFeatures,
  parsePlatforms,
} from '../../../server/src/geo/cityNet';

const CACHE = 'dl-city-v1';
const KEY = 'https://dresden-live.invalid/city.json';
const MAX_AGE_MS = 7 * 86_400_000;

async function fromCache(): Promise<OgcLines | null> {
  try {
    const res = await (await caches.open(CACHE)).match(KEY);
    return res ? ((await res.json()) as OgcLines) : null;
  } catch {
    return null;
  }
}

async function toCache(data: OgcLines): Promise<void> {
  try {
    await (await caches.open(CACHE)).put(KEY, new Response(JSON.stringify(data)));
  } catch {
    /* kein Cache verfügbar – dann eben nächstes Mal neu laden */
  }
}

async function getJson(layer: string): Promise<FeatureCollection> {
  const res = await fetch(`${OGC_BASE}/collections/${layer}/items?f=json&limit=10000`);
  if (!res.ok) throw new Error(`Liniennetz ${layer}: HTTP ${res.status}`);
  return (await res.json()) as FeatureCollection;
}

export async function loadCityNet(): Promise<OgcLines | null> {
  const cached = await fromCache();
  if (cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached;
  try {
    const result: OgcLines = { fetchedAt: Date.now(), tram: [], bus: [] };
    for (const l of LAYERS) result[l.mode] = parseLineFeatures(await getJson(l.id), l.lineProp);
    if (!result.tram.length) throw new Error('keine Straßenbahnlinien');
    try {
      result.platforms = parsePlatforms(await getJson(PLATFORM_LAYER));
    } catch {
      /* Steige sind optional */
    }
    await toCache(result);
    return result;
  } catch (err) {
    console.warn('Liniennetz der Stadt nicht geladen:', err);
    return cached;
  }
}
