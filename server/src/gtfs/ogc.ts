/**
 * Liniengeometrien aus der OGC API Features der Stadt Dresden.
 * Achtung: Die items-Links in /collections sind fehlerhaft, der richtige Pfad
 * ist /collections/{id}/items. Ohne limit kommen nur 10 Features.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type FeatureCollection,
  LAYERS,
  type OgcLines,
  PLATFORM_LAYER,
  parseLineFeatures,
  parsePlatforms,
} from '../geo/cityNet.js';
import { config } from '../config.js';
import { errMsg, fetchJson } from '../util/http.js';
import { log } from '../util/log.js';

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
        `${config.ogcBase}/collections/${PLATFORM_LAYER}/items?f=json&limit=10000`,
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

export type { LineFeature } from '../geo/network.js';
export type { OgcLines, OgcPlatform } from '../geo/cityNet.js';
export { parseLineFeatures, parsePlatforms } from '../geo/cityNet.js';
