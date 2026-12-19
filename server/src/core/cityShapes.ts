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
import type { OsmLines } from '../geo/osmRail.js';
import {
  type PatternShape,
  type RouteFn,
  buildPatternShape,
  chainRouters,
  multiNetworkRouter,
  networkRouter,
} from '../geo/patternShape.js';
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

/** OSM-Linienverläufe je Linienname, je Relation ein eigenes Netz */
function osmNets(osm: OsmLines | null | undefined): Map<string, Network[]> {
  const out = new Map<string, Network[]>();
  for (const f of osm?.lines ?? []) {
    const l = out.get(f.line) ?? [];
    l.push(new Network([f], { snap: 1, joinDangling: 30 }));
    out.set(f.line, l);
  }
  return out;
}

/** Übernimmt die bisherigen exakten Abschnitte einer Fahrtvariante */
function keepOldSegments(p: Pattern): RouteFn {
  const line = p.line;
  const sd = p.stopDist;
  const ex = p.segExact;
  return (_a, _b, i) => {
    if (!ex[i]) return null;
    const s0 = sd[i]!;
    const s1 = sd[i + 1]!;
    const out: XY[] = [line.at(s0)];
    for (let k = 0; k < line.pts.length; k++) {
      const c = line.cum[k]!;
      if (c > s0 + 0.01 && c < s1 - 0.01) out.push(line.pts[k]!);
    }
    out.push(line.at(s1));
    return out;
  };
}

/**
 * Entfernt alles, was aus dem städtischen Liniennetz stammt. Straßenbahn- und
 * Busverläufe kommen dann – soweit vorhanden – aus OpenStreetMap (ODbL).
 */
export function stripCityData(m: Model, osm?: OsmLines | null): void {
  const nets = osmNets(osm);
  const cache = new Map<string, XY[] | null>();
  // S-Bahn-Verläufe stammen aus OpenStreetMap (ODbL) und bleiben erhalten
  for (const p of patternsOf(m)) {
    const r = m.routes.get(p.routeId);
    if (!r || r.mode === 'sbahn') continue;
    setShape(
      p,
      buildPatternShape(stopXY(m, p), multiNetworkRouter(nets.get(r.name) ?? [], r.name, cache)),
    );
  }
  for (const s of m.stops.values()) s.platform = null;
  m.cityData = false;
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
    // Stadtnetz zuerst; wo es keinen Weg findet, bleibt der bisherige (OSM-)Verlauf
    const router = chainRouters(networkRouter(nets[r.mode], r.name, cache), keepOldSegments(p));
    const shape = buildPatternShape(stopXY(m, p), router);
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
  m.cityData = true;
  return { patterns: pats.length, quality, platforms };
}
