/**
 * Liniennetz und Steige der Landeshauptstadt Dresden (OGC API Features):
 * Parser und Steig-Abgleich ohne Node-Abhängigkeiten. Genutzt vom Import und
 * von der Handy-Version, die die Daten selbst bei der Stadt abruft.
 */
import type { Mode } from '@dl/shared';
import { type LonLat, dist, toXY } from './geo.js';
import type { LineFeature } from './network.js';

export const OGC_BASE = 'https://kommisdd.dresden.de/net4/public/ogcapi';
/** Ebene mit den Steigen (Haltestellenkataster) */
export const PLATFORM_LAYER = 'L1233';

export interface GeoJsonFeature {
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown>;
}

export interface FeatureCollection {
  features?: GeoJsonFeature[];
}

export const LAYERS: { mode: Exclude<Mode, 'sbahn'>; id: string; lineProp: string }[] = [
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

/**
 * Ordnet einem GTFS-Steig die Steignummer aus dem städtischen Kataster zu.
 * Die Namen sind in beiden Quellen unterschiedlich abgekürzt, deshalb:
 * nächster Katastersteig bis 12 m unabhängig vom Namen, sonst gleicher
 * (normalisierter) Name bis 40 m.
 */
export function platformMatcher(
  platforms: OgcPlatform[],
): (name: string, lon: number, lat: number) => string | null {
  const norm = (n: string) =>
    n
      .toLowerCase()
      .replace(/str(\.|\b)/g, 'straße')
      .replace(/pl(\.|\b)/g, 'platz')
      .replace(/[^a-zäöüß0-9]/g, '');
  const items = platforms.map((p) => ({ ...p, key: norm(p.name), xy: toXY([p.lon, p.lat]) }));
  return (name, lon, lat) => {
    const here = toXY([lon, lat]);
    const key = norm(name);
    let near: { d: number; steig: string } | null = null;
    let named: { d: number; steig: string } | null = null;
    for (const c of items) {
      const d = dist(c.xy, here);
      if (d > 40) continue;
      if (d <= 12 && (!near || d < near.d)) near = { d, steig: c.steig };
      if (c.key === key && (!named || d < named.d)) named = { d, steig: c.steig };
    }
    return (near ?? named)?.steig ?? null;
  };
}
