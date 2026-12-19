/**
 * Gemeinsame Typen für Server und Client von Bimmel.
 * Alle Zeiten sind Unix-Millisekunden, Koordinaten [lon, lat] in WGS84.
 */

export type Mode = 'tram' | 'bus' | 'sbahn';

/** Herkunft einer Fahrzeugposition. */
export type PositionSource = 'realtime' | 'schedule' | 'tlms';

/** Wie verlässlich ist der Streckenverlauf, auf dem das Fahrzeug gezeichnet wird? */
export type GeometryQuality = 'exact' | 'partial' | 'approx';

export interface LineInfo {
  id: string; // route_id
  name: string; // z. B. "3", "62"
  mode: Mode;
  color: string; // #rrggbb
  textColor: string; // #rrggbb
  sort: number;
}

export interface StopInfo {
  id: string; // parent_station oder stop_id
  name: string; // ohne "Dresden "-Präfix
  lon: number;
  lat: number;
  lines: string[]; // route_ids
  modes: Mode[];
}

/**
 * Ein Fahrzeug im Live-Snapshot. `track` enthält Positionen ab `trackStart`
 * im Abstand von `trackStep` ms entlang der echten Geometrie, damit der Client
 * flüssig (60 fps) zwischen den Stützstellen interpolieren kann.
 */
export interface LiveVehicle {
  id: string; // trip_id + "@" + Betriebstag
  tripId: string;
  lineId: string;
  headsign: string;
  delay: number | null; // Sekunden, null = unbekannt
  source: PositionSource;
  geometry: GeometryQuality;
  state: 'waiting' | 'stopped' | 'moving';
  /** Name der nächsten bzw. aktuellen Haltestelle */
  nextStop: string;
  /** Fahrtrichtung in Grad (0 = Nord) entlang der Strecke */
  bearing: number;
  /** Delta-kodiert: [lon0*1e5, lat0*1e5, dLon1, dLat1, ...] als Ganzzahlen */
  track: number[];
  /** Alter der Echtzeitmeldung für diese Fahrt in Sekunden (nur bei Echtzeit) */
  rtAge?: number;
  /** Für diese Fahrt liegt eine Störungsmeldung vor */
  alert?: boolean;
}

export interface ServiceAlert {
  header: string;
  description: string;
  /** Störung im engeren Sinn (Umleitung, Ausfall …) statt allgemeiner Hinweis */
  disruption: boolean;
}

export interface FeedStatus {
  ok: boolean;
  /** Zeitpunkt der letzten erfolgreichen Aktualisierung */
  updatedAt: number | null;
  message?: string;
}

export interface LiveStatus {
  schedule: FeedStatus & { version?: string; validUntil?: string };
  /** unsupported: Echtzeit hier grundsätzlich nicht abrufbar (Browser ohne App) */
  realtime: FeedStatus & { tripsWithRealtime?: number; unsupported?: boolean };
  tlms: FeedStatus & { enabled: boolean; vehicles?: number };
}

export interface LiveSnapshot {
  serverTime: number;
  trackStart: number;
  trackStep: number;
  vehicles: LiveVehicle[];
  status: LiveStatus;
}

export interface UpcomingStop {
  stopId: string;
  /** Station (Haltestelle) zum Steig */
  stationId?: string;
  name: string;
  scheduled: number;
  predicted: number | null;
  passed: boolean;
  skipped?: boolean;
}

export interface VehicleDetail {
  id: string;
  tripId: string;
  lineId: string;
  headsign: string;
  delay: number | null;
  source: PositionSource;
  geometry: GeometryQuality;
  stops: UpcomingStop[];
  /** Hinweise aus dem Echtzeit-Feed */
  alerts?: ServiceAlert[];
  /** Alter der Echtzeitmeldung in Sekunden */
  rtAge?: number;
}

export interface Departure {
  tripId: string;
  vehicleId: string;
  lineId: string;
  headsign: string;
  platform: string | null;
  scheduled: number;
  predicted: number | null;
  delay: number | null;
  canceled: boolean;
  realtime: boolean;
  /** Störungsmeldung zu dieser Fahrt */
  alert?: boolean;
}

export interface StopDepartures {
  stop: StopInfo;
  generatedAt: number;
  departures: Departure[];
}

export interface Meta {
  lines: LineInfo[];
  stops: StopInfo[];
  scheduleVersion: string | null;
  attribution: string[];
}

/** Dekodiert einen delta-kodierten Track in [lon, lat]-Paare. */
export function decodeTrack(track: number[]): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < track.length; i += 2) {
    x += track[i]!;
    y += track[i + 1]!;
    out.push([x / 1e5, y / 1e5]);
  }
  return out;
}

/** Gegenstück zu {@link decodeTrack}. */
export function encodeTrack(points: [number, number][]): number[] {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (const [lon, lat] of points) {
    const x = Math.round(lon * 1e5);
    const y = Math.round(lat * 1e5);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

/** Linienschema (U-Bahn-Plan-Stil): Hauptlinienweg mit Fahrzeugen */
export interface LineSchema {
  lineId: string;
  stations: { id: string; name: string }[];
  vehicles: {
    id: string;
    /** Position als gebrochener Index in `stations` */
    pos: number;
    /** +1 = in Listenrichtung, −1 = entgegen */
    dir: 1 | -1;
    delay: number | null;
    headsign: string;
  }[];
}

export * from './ride.js';

/** „Wohin komme ich in x Minuten?“: erreichbare Haltestellen ab einem Ort */
export interface ReachResult {
  origin: [number, number];
  /** Abfahrtszeit (Unix-ms) */
  at: number;
  maxMin: number;
  /** je erreichbarer Haltestelle: [lon, lat, Minuten bis zur Ankunft] */
  points: [number, number, number][];
}
