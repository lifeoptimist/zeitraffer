/**
 * Streckenverläufe und Steige aus dem Liniennetz der Stadt auf ein geladenes
 * Modell anwenden – oder sie entfernen.
 *
 * Hintergrund: Die OGC API der Stadt nennt keine Lizenz. Der öffentlich
 * verteilte Fahrplanexport (GitHub Pages) enthält deshalb nur Daten aus dem
 * GTFS-Fahrplan (Luftlinie zwischen den Halten). Die Handy-Version lädt das
 * Liniennetz selbst bei der Stadt und rechnet die echten Verläufe lokal.
 */
import { type OgcLines, platformMatcher } from '../geo/cityNet.js';
import { Polyline, type XY, toLonLat, toXY } from '../geo/geo.js';
import { Network } from '../geo/network.js';
import { type PatternShape, buildPatternShape, networkRouter } from '../geo/patternShape.js';
import type { Model, Pattern } from './modelData.js';
import { DEFAULT_DWELL, applyDwell, smoothTimes } from './trip.js';

function patternsOf(m: Model): Pattern[] {
  const out = new Map<number, Pattern>();
  for (const t of m.tripList) out.set(t.pattern.id, t.pattern);
  return [...out.values()];
}

function stopXY(m: Model, p: Pattern): XY[] {
  return p.stopIds.map((id) => {
    const s = m.stops.get(id);
    return toXY([s?.lon ?? 0, s?.lat ?? 0]);
  });
}

function setShape(p: Pattern, shape: PatternShape): void {
  p.coords = shape.points.map((xy) => {
    const [lon, lat] = toLonLat(xy);
    return [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
  });
  p.line = new Polyline(p.coords.map(toXY));
  p.stopDist = Float64Array.from(shape.stopDist);
  p.segExact = Uint8Array.from(shape.segExact, (b) => (b ? 1 : 0));
  p.quality = shape.quality;
}

/** Geglättete Fahrzeiten hängen an den Haltabständen: neu berechnen. */
function recomputeTimes(m: Model): void {
  for (const t of m.tripList) {
    const mode = m.routes.get(t.routeId)?.mode ?? 'bus';
    t.eff = applyDwell(
      smoothTimes({ arr: t.arr, dep: t.dep, dist: t.pattern.stopDist }),
      DEFAULT_DWELL[mode],
    );
  }
}

/** Entfernt alles, was aus dem städtischen Liniennetz stammt. */
export function stripCityData(m: Model): void {
  // S-Bahn-Verläufe stammen aus OpenStreetMap (ODbL) und bleiben erhalten
  for (const p of patternsOf(m)) {
    if (m.routes.get(p.routeId)?.mode === 'sbahn') continue;
    setShape(p, buildPatternShape(stopXY(m, p), null));
  }
  for (const s of m.stops.values()) s.platform = null;
  recomputeTimes(m);
}

export interface CityStats {
  patterns: number;
  quality: Record<string, number>;
  platforms: number;
}

/** Wendet Liniennetz und Steige der Stadt auf das Modell an. */
export function applyCityData(m: Model, ogc: OgcLines): CityStats {
  const nets = {
    tram: ogc.tram.length ? new Network(ogc.tram) : null,
    bus: ogc.tram.length || ogc.bus.length ? new Network([...ogc.bus, ...ogc.tram]) : null,
  };
  const cache = new Map<string, XY[] | null>();
  const quality: Record<string, number> = {};
  const pats = patternsOf(m).filter((p) => m.routes.get(p.routeId)?.mode !== 'sbahn');
  for (const p of pats) {
    const r = m.routes.get(p.routeId);
    if (!r || r.mode === 'sbahn') continue;
    const shape = buildPatternShape(stopXY(m, p), networkRouter(nets[r.mode], r.name, cache));
    quality[shape.quality] = (quality[shape.quality] ?? 0) + 1;
    setShape(p, shape);
  }
  recomputeTimes(m);
  let platforms = 0;
  if (ogc.platforms?.length) {
    const match = platformMatcher(ogc.platforms);
    const used = new Set(pats.flatMap((p) => p.stopIds)); // nur Straßenbahn-/Bushalte
    for (const s of m.stops.values()) {
      if (!s.parent || !used.has(s.id)) continue;
      s.platform = match(s.name, s.lon, s.lat);
      if (s.platform) platforms++;
    }
  }
  return { patterns: pats.length, quality, platforms };
}
