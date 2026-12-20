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
  type OsmLines,
  type OsmRail,
  bboxAround,
  findLineRelations,
  TRACKS_LINE,
  findSbahnRelations,
  findTrackRelations,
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
    // ältere Caches ohne Streckengleise neu laden
    if (cached.tracks && Date.now() - s.mtimeMs < config.ogcMaxAgeMs) return cached;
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
    result.tracks = [];
    for (const id of findTrackRelations(map)) {
      const full = await fetchJson<OsmJson>(`${config.osmApi}/relation/${id}/full.json`);
      const f = parseRelationFull(full, id, TRACKS_LINE);
      if (f) result.tracks.push(f);
    }
    log.info(
      `OSM: ${result.tracks.length} Streckenrelationen, ${result.lines.length} S-Bahn-Relationen (${[...new Set(rels.map((r) => r.line))].join(', ')})`,
    );
    await writeFile(file, JSON.stringify(result));
    return result;
  } catch (err) {
    log.warn(`OSM-Abruf fehlgeschlagen: ${errMsg(err)}${cached ? ' – nutze Cache' : ''}`);
    return cached;
  }
}

/** Eine Linie mit einigen Haltepositionen entlang ihrer längsten Fahrtvariante */
export interface LineSample {
  name: string;
  mode: 'tram' | 'bus';
  stops: [number, number][];
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Linienverläufe der Straßenbahn- und Buslinien aus OSM. Zum Finden der
 * Relationen wird an einigen Halten jeder Linie ein kleiner Kartenausschnitt
 * abgefragt (/map), danach je Relation der Verlauf (/relation/{id}/full).
 * Ergebnis wird eine Woche zwischengespeichert; sparsam und nacheinander.
 */
export async function loadOsmLines(
  samples: LineSample[],
  dataDir = config.dataDir,
): Promise<OsmLines | null> {
  const file = path.join(dataDir, 'osm-lines.json');
  let cached: OsmLines | null = null;
  try {
    const s = await stat(file);
    cached = JSON.parse(await readFile(file, 'utf8')) as OsmLines;
    if (Date.now() - s.mtimeMs < config.ogcMaxAgeMs) return cached;
  } catch {
    /* kein Cache */
  }
  if (!samples.length) return cached;
  const result: OsmLines = { fetchedAt: Date.now(), lines: [] };
  const seen = new Set<number>();
  let calls = 0;
  let failures = 0;
  try {
    for (const l of samples) {
      const ids = new Set<number>();
      for (const [lon, lat] of l.stops) {
        if (ids.size >= 2) break;
        try {
          const map = await fetchJson<OsmJson>(
            `${config.osmApi}/map.json?bbox=${bboxAround(lon, lat)}`,
          );
          calls++;
          for (const id of findLineRelations(map, l.name, l.mode)) ids.add(id);
        } catch (err) {
          failures++;
          log.warn(`OSM /map für Linie ${l.name}: ${errMsg(err)}`);
          if (failures > 8) throw new Error('zu viele Fehler');
        }
        await pause(250);
      }
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const full = await fetchJson<OsmJson>(`${config.osmApi}/relation/${id}/full.json`);
        calls++;
        const f = parseRelationFull(full, id, l.name);
        if (f) result.lines.push({ ...f, mode: l.mode });
        await pause(250);
      }
    }
    const lines = new Set(result.lines.map((f) => f.line));
    log.info(`OSM: ${result.lines.length} Relationen für ${lines.size} Linien (${calls} Abrufe)`);
    if (!result.lines.length) throw new Error('keine Relationen gefunden');
    await writeFile(file, JSON.stringify(result));
    return result;
  } catch (err) {
    log.warn(`OSM-Linien nicht geladen: ${errMsg(err)}${cached ? ' – nutze Cache' : ''}`);
    return cached;
  }
}
