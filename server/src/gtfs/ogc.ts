/**
 * Liniengeometrien aus der OGC API Features der Stadt Dresden.
 * Achtung: Die items-Links in /collections sind fehlerhaft, der richtige Pfad
 * ist /collections/{id}/items. Ohne limit kommen nur 10 Features.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Mode } from '@dl/shared';
import type { LonLat } from '../geo/geo.js';
import type { LineFeature } from '../geo/network.js';
import { config } from '../config.js';
import { errMsg, fetchJson } from '../util/http.js';
import { log } from '../util/log.js';

interface GeoJsonFeature {
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown>;
}

interface FeatureCollection {
  features?: GeoJsonFeature[];
}

const LAYERS: { mode: Mode; id: string; lineProp: string }[] = [
  { mode: 'tram', id: 'L457', lineProp: 'slinie' },
  { mode: 'bus', id: 'L1076', lineProp: 'buslinie' },
];

export interface OgcPlatform {
  name: string;
  steig: string;
  lon: number;
  lat: number;
}

export interface OgcLines {
  fetchedAt: number;
  tram: LineFeature[];
  bus: LineFeature[];
  /** Steige aus dem Haltestellenkataster (L1233) */
  platforms?: OgcPlatform[];
}

export function parsePlatforms(fc: FeatureCollection): OgcPlatform[] {
  const out: OgcPlatform[] = [];
  for (const f of fc.features ?? []) {
    if (f.geometry?.type !== 'Point') continue;
    const [lon, lat] = f.geometry.coordinates as LonLat;
    const name = String(f.properties.hst_name ?? '').trim();
    const steig = String(f.properties.steig ?? '').trim();
    if (name && steig && Number.isFinite(lon) && Number.isFinite(lat))
      out.push({ name, steig, lon, lat });
  }
  return out;
}

export function parseLineFeatures(fc: FeatureCollection, lineProp: string): LineFeature[] {
  const out: LineFeature[] = [];
  for (const f of fc.features ?? []) {
    const line = String(f.properties[lineProp] ?? '').trim();
    if (!line || !f.geometry) continue;
    let parts: LonLat[][] = [];
    if (f.geometry.type === 'LineString') parts = [f.geometry.coordinates as LonLat[]];
    else if (f.geometry.type === 'MultiLineString') parts = f.geometry.coordinates as LonLat[][];
    parts = parts.filter((p) => Array.isArray(p) && p.length >= 2);
    if (parts.length) out.push({ line, parts });
  }
  return out;
}

/** Lädt die Linien, nutzt einen Plattencache und fällt bei Fehlern auf ihn zurück. */
export async function loadOgcLines(dataDir = config.dataDir): Promise<OgcLines | null> {
  const file = path.join(dataDir, 'ogc-lines.json');
  let cached: OgcLines | null = null;
  try {
    const s = await stat(file);
    cached = JSON.parse(await readFile(file, 'utf8')) as OgcLines;
    if (Date.now() - s.mtimeMs < config.ogcMaxAgeMs) return cached;
  } catch {
    /* kein Cache */
  }
  try {
    const result: OgcLines = { fetchedAt: Date.now(), tram: [], bus: [] };
    for (const layer of LAYERS) {
      const url = `${config.ogcBase}/collections/${layer.id}/items?f=json&limit=10000`;
      const fc = await fetchJson<FeatureCollection>(url);
      result[layer.mode] = parseLineFeatures(fc, layer.lineProp);
      log.info(`OGC ${layer.id}: ${result[layer.mode].length} Linien-Features`);
    }
    if (!result.tram.length) throw new Error('OGC lieferte keine Straßenbahnlinien');
    try {
      const fc = await fetchJson<FeatureCollection>(
        `${config.ogcBase}/collections/L1233/items?f=json&limit=10000`,
      );
      result.platforms = parsePlatforms(fc);
      log.info(`OGC L1233: ${result.platforms.length} Steige`);
    } catch (err) {
      log.warn(`Steige (L1233) nicht geladen: ${errMsg(err)}`);
    }
    await writeFile(file, JSON.stringify(result));
    return result;
  } catch (err) {
    log.warn(`OGC-Abruf fehlgeschlagen: ${errMsg(err)}${cached ? ' – nutze Cache' : ''}`);
    return cached;
  }
}
