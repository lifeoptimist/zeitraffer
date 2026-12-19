/**
 * Dekodierung des GTFS-RT-Feeds – ohne Node-Abhängigkeiten, damit sie auch
 * im Browser (Web Worker der Handy-Version) läuft.
 */
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type { StopUpdate } from '../core/trip.js';

const { transit_realtime: T } = GtfsRealtimeBindings;

export interface TripRealtime {
  canceled: boolean;
  updates: StopUpdate[];
}

export interface RealtimeSnapshot {
  /** Zeitstempel aus dem Feed-Header (Unix-ms) */
  feedTime: number;
  /** Schlüssel: `${tripId}|${startDate}`; ohne start_date `${tripId}|` */
  trips: Map<string, TripRealtime>;
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v && 'toNumber' in v)
    return (v as { toNumber(): number }).toNumber();
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const SR_SKIPPED = 1;
const SR_NO_DATA = 2;
const TRIP_CANCELED = 3;

/** Dekodiert einen Feed und behält nur Fahrten, für die `keep` true liefert. */
export function decodeFeed(buf: Uint8Array, keep: (tripId: string) => boolean): RealtimeSnapshot {
  const feed = T.FeedMessage.decode(buf);
  const trips = new Map<string, TripRealtime>();
  for (const e of feed.entity) {
    const tu = e.tripUpdate;
    const tripId = tu?.trip?.tripId;
    if (!tu || !tripId || !keep(tripId)) continue;
    const canceled = tu.trip.scheduleRelationship === TRIP_CANCELED;
    const updates: StopUpdate[] = [];
    for (const s of tu.stopTimeUpdate ?? []) {
      if (s.stopSequence === null || s.stopSequence === undefined) continue;
      const hasArr = s.arrival && Object.prototype.hasOwnProperty.call(s.arrival, 'delay');
      const hasDep = s.departure && Object.prototype.hasOwnProperty.call(s.departure, 'delay');
      updates.push({
        seq: s.stopSequence,
        arrDelay: hasArr ? toNum(s.arrival!.delay) : null,
        depDelay: hasDep ? toNum(s.departure!.delay) : null,
        arrTime: s.arrival?.time ? toNum(s.arrival.time) : null,
        depTime: s.departure?.time ? toNum(s.departure.time) : null,
        skipped: s.scheduleRelationship === SR_SKIPPED,
        noData: s.scheduleRelationship === SR_NO_DATA,
      });
    }
    const rt: TripRealtime = { canceled, updates };
    const date = tu.trip.startDate ?? '';
    // Ohne start_date gilt das Update für den Betriebstag, an dem die Fahrt gerade läuft
    trips.set(`${tripId}|${date}`, rt);
  }
  const ts = toNum(feed.header?.timestamp);
  return { feedTime: ts ? ts * 1000 : Date.now(), trips };
}
