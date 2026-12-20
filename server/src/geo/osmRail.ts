/**
 * Gleisverläufe der S-Bahn aus OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL).
 * Quelle sind die Linien-Relationen (route=train), die an Dresden Hbf halten.
 * Reine Parser ohne Node-Abhängigkeiten.
 */
import type { LonLat } from './geo.js';
import type { LineFeature } from './network.js';

export const OSM_API = 'https://api.openstreetmap.org/api/0.6';
/** Kleiner Ausschnitt um die Bahnsteige von Dresden Hbf: alle S-Bahn-Linien halten hier */
export const OSM_HBF_BBOX = '13.7305,51.0393,13.7335,51.0413';
/** Linien, die wir übernehmen */
export const SBAHN_LINES = ['S1', 'S2', 'S3', 'S8'] as const;

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}

export interface OsmJson {
  elements?: OsmElement[];
}

export interface OsmRail {
  fetchedAt: number;
  lines: LineFeature[];
  /**
   * Streckengleise (route=tracks) ab Dresden Hbf. Ersatz, wo einer S-Bahn-
   * Relation Abschnitte fehlen (z. B. S3 zwischen Hbf und Plauen).
   */
  tracks?: LineFeature[];
}

/** Linienname, unter dem die Streckengleise im Netz geführt werden */
export const TRACKS_LINE = '*';

/** "S 1" → "S1"; null, wenn es keine der gewünschten Linien ist */
export function sbahnRef(ref: string | undefined): string | null {
  const r = (ref ?? '').replace(/\s+/g, '').toUpperCase();
  return (SBAHN_LINES as readonly string[]).includes(r) ? r : null;
}

/** IDs der S-Bahn-Relationen aus einer /map-Antwort */
export function findSbahnRelations(map: OsmJson): { id: number; line: string }[] {
  const out: { id: number; line: string }[] = [];
  for (const e of map.elements ?? []) {
    if (e.type !== 'relation' || e.tags?.route !== 'train') continue;
    const line = sbahnRef(e.tags.ref);
    if (line && /Oberelbe/.test(e.tags.network ?? '')) out.push({ id: e.id, line });
  }
  return out;
}

/** IDs der Streckenrelationen (route=tracks) aus einer /map-Antwort */
export function findTrackRelations(map: OsmJson): number[] {
  return (map.elements ?? [])
    .filter((e) => e.type === 'relation' && e.tags?.route === 'tracks')
    .map((e) => e.id);
}

/** Gleise einer Relation (Antwort von /relation/{id}/full) als Linienstück */
export function parseRelationFull(full: OsmJson, id: number, line: string): LineFeature | null {
  const nodes = new Map<number, LonLat>();
  const ways = new Map<number, number[]>();
  let rel: OsmElement | undefined;
  for (const e of full.elements ?? []) {
    if (e.type === 'node' && e.lon !== undefined && e.lat !== undefined)
      nodes.set(e.id, [e.lon, e.lat]);
    else if (e.type === 'way' && e.nodes) ways.set(e.id, e.nodes);
    else if (e.type === 'relation' && e.id === id) rel = e;
  }
  if (!rel?.members) return null;
  const parts: LonLat[][] = [];
  for (const m of rel.members) {
    // Bahnsteige und Halte-Knoten gehören nicht zum Gleis
    if (m.type !== 'way' || /platform|stop/.test(m.role)) continue;
    const refs = ways.get(m.ref);
    if (!refs) continue;
    const pts = refs.map((r) => nodes.get(r)).filter((p): p is LonLat => !!p);
    if (pts.length >= 2) parts.push(pts);
  }
  return parts.length ? { line, parts } : null;
}

// ---------------- Straßenbahn und Bus ----------------

/** Linienverläufe für Straßenbahn und Bus aus OSM (Lücken im Netz der Stadt füllen) */
export interface OsmLines {
  fetchedAt: number;
  lines: (LineFeature & { mode: 'tram' | 'bus' })[];
}

const DVB_NETWORK = /VVO|Oberelbe|DVB|Dresdner Verkehrsbetriebe/i;

/** Relationen einer DVB-Linie (route=tram|bus, passende ref) aus einer /map-Antwort */
export function findLineRelations(map: OsmJson, line: string, mode: 'tram' | 'bus'): number[] {
  const want = line.replace(/\s+/g, '').toUpperCase();
  const out: number[] = [];
  for (const e of map.elements ?? []) {
    if (e.type !== 'relation' || e.tags?.route !== mode) continue;
    const ref = (e.tags.ref ?? '').replace(/\s+/g, '').toUpperCase();
    if (ref !== want) continue;
    const net = `${e.tags.network ?? ''} ${e.tags.operator ?? ''}`;
    if (!DVB_NETWORK.test(net)) continue;
    out.push(e.id);
  }
  return out;
}

/** Kleiner Ausschnitt um einen Punkt (ca. 170 × 180 m) für /map */
export function bboxAround(lon: number, lat: number): string {
  const f = (v: number) => v.toFixed(5);
  return `${f(lon - 0.0012)},${f(lat - 0.0008)},${f(lon + 0.0012)},${f(lat + 0.0008)}`;
}
