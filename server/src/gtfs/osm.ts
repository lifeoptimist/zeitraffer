/**
 * Lädt die S-Bahn-Gleise aus OpenStreetMap (offizielle API, wenige Abrufe pro
 * Woche) und hält sie im Plattencache. Bei Fehlern wird der Cache genutzt.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import {
  OSM_HBF_BBOX,
  type OsmJson,
  type OsmRail,
  findSbahnRelations,
  parseRelationFull,
} from '../geo/osmRail.js';
import { errMsg, fetchJson } from '../util/http.js';
import { log } from '../util/log.js';

export async function loadOsmRail(dataDir = config.dataDir): Promise<OsmRail | null> {
  const file = path.join(dataDir, 'osm-rail.json');
  let cached: OsmRail | null = null;
  try {
    const s = await stat(file);
    cached = JSON.parse(await readFile(file, 'utf8')) as OsmRail;
    if (Date.now() - s.mtimeMs < config.ogcMaxAgeMs) return cached;
  } catch {
    /* kein Cache */
  }
  try {
    const map = await fetchJson<OsmJson>(`${config.osmApi}/map.json?bbox=${OSM_HBF_BBOX}`);
    const rels = findSbahnRelations(map);
    if (!rels.length) throw new Error('keine S-Bahn-Relationen gefunden');
    const result: OsmRail = { fetchedAt: Date.now(), lines: [] };
    for (const r of rels) {
      const full = await fetchJson<OsmJson>(`${config.osmApi}/relation/${r.id}/full.json`);
      const f = parseRelationFull(full, r.id, r.line);
      if (f) result.lines.push(f);
    }
    log.info(
      `OSM: ${result.lines.length} S-Bahn-Relationen (${[...new Set(rels.map((r) => r.line))].join(', ')})`,
    );
    await writeFile(file, JSON.stringify(result));
    return result;
  } catch (err) {
    log.warn(`OSM-Abruf fehlgeschlagen: ${errMsg(err)}${cached ? ' – nutze Cache' : ''}`);
    return cached;
  }
}
