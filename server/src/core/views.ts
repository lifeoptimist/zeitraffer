/**
 * Abgeleitete Sichten auf das Modell (Metadaten, Liniennetz, Fahrplanstatus).
 * Ohne Node-Abhängigkeiten: genutzt vom Server und von der Handy-Version.
 */
import type { FeedStatus, Meta } from '@dl/shared';
import type { Feature, FeatureCollection } from 'geojson';
import { simplify, toLonLat, toXY } from '../geo/geo.js';
import type { Model, Pattern } from './modelData.js';
import { localDateOf } from './time.js';

export const ATTRIBUTION = [
  'Fahrplan: DELFI e.V. via gtfs.de',
  'Echtzeit: gtfs.de (CC BY-SA 4.0), VVO (DL-DE->BY-2.0)',
  'Liniennetz & Haltestellen: Landeshauptstadt Dresden',
  'Gleise und Linienverläufe: © OpenStreetMap-Mitwirkende (ODbL)',
];

export function buildMeta(m: Model): Meta {
  return {
    lines: [...m.routes.values()].sort((a, b) => a.sort - b.sort),
    stops: m.stations,
    scheduleVersion: m.version,
    attribution: ATTRIBUTION,
  };
}

/** Fahrplanstatus: geladen, noch nicht da oder abgelaufen */
export function scheduleStatus(
  m: Model | null,
  now: number,
  tz: string,
  loadingMessage: string,
): FeedStatus & { version?: string; validUntil?: string } {
  let ok = false;
  let message: string | undefined;
  if (!m) message = loadingMessage;
  else if (m.validUntil && localDateOf(now, tz) > m.validUntil)
    message = 'Fahrplan abgelaufen – Aktualisierung fehlgeschlagen';
  else ok = true;
  return {
    ok,
    updatedAt: m?.importedAt ?? null,
    message,
    version: m?.version ?? undefined,
    validUntil: m?.validUntil ? String(m.validUntil) : undefined,
  };
}

/**
 * Liniennetz als GeoJSON. Je Linie nur die häufigen Fahrtvarianten
 * (≥ 10 % der Fahrten der Linie), vereinfacht auf 2 m.
 */
export function buildNetwork(m: Model): FeatureCollection {
  const counts = new Map<number, number>();
  const patterns = new Map<number, Pattern>();
  for (const t of m.tripList) {
    counts.set(t.pattern.id, (counts.get(t.pattern.id) ?? 0) + 1);
    patterns.set(t.pattern.id, t.pattern);
  }
  const byRoute = new Map<string, number>();
  for (const [pid, n] of counts) {
    const r = patterns.get(pid)!.routeId;
    byRoute.set(r, Math.max(byRoute.get(r) ?? 0, n));
  }
  const features: Feature[] = [];
  const seen = new Set<string>();
  for (const [pid, p] of patterns) {
    const route = m.routes.get(p.routeId);
    if (!route) continue;
    if ((counts.get(pid) ?? 0) < 0.1 * (byRoute.get(p.routeId) ?? 0)) continue;
    const pts = simplify(p.coords.map(toXY), 2).map((xy) => {
      const [lon, lat] = toLonLat(xy);
      return [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
    });
    const key = `${p.routeId}|${JSON.stringify(pts)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    features.push({
      type: 'Feature',
      properties: {
        line: route.id,
        name: route.name,
        mode: route.mode,
        color: route.color,
        sort: route.sort,
      },
      geometry: { type: 'LineString', coordinates: pts },
    });
  }
  return { type: 'FeatureCollection', features };
}
