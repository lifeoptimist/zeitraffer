/**
 * GTFS-RT-Poller für gtfs.de. Der Feed umfasst ganz Deutschland (~15 MB);
 * wir fragen daher höchstens alle 30 s an, nutzen gzip und ETag (304) und
 * behalten nur Fahrten aus dem DVB-Auszug.
 */
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type { StopUpdate } from '../core/trip.js';
import { config } from '../config.js';
import { Backoff, type Validators, errMsg, fetchBuffer } from '../util/http.js';
import { log } from '../util/log.js';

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

export interface RealtimeStatus {
  ok: boolean;
  lastSuccess: number | null;
  feedTime: number | null;
  error: string | null;
  trips: number;
}

export class RealtimePoller {
  private snapshot: RealtimeSnapshot | null = null;
  private validators: Validators = {};
  private backoff = new Backoff(config.rtIntervalMs, 10 * 60_000);
  private timer: NodeJS.Timeout | null = null;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private stopped = false;

  constructor(private keep: (tripId: string) => boolean) {}

  setFilter(keep: (tripId: string) => boolean): void {
    this.keep = keep;
    this.validators = {}; // nach neuem Fahrplan vollständig neu laden
  }

  start(): void {
    this.stopped = false;
    void this.poll();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async poll(): Promise<void> {
    try {
      const res = await fetchBuffer(config.gtfsRtUrl, this.validators, 45_000);
      if (!res.notModified && res.data) {
        this.snapshot = decodeFeed(res.data, this.keep);
        this.validators = res.validators;
      }
      this.lastSuccess = Date.now();
      this.lastError = null;
      this.backoff.success();
    } catch (err) {
      this.backoff.failure();
      this.lastError = errMsg(err);
      log.warn(`GTFS-RT fehlgeschlagen (${this.backoff.failureCount}×): ${this.lastError}`);
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.poll(), this.backoff.nextDelay());
  }

  /** Echtzeit nur liefern, wenn sie frisch genug ist */
  current(now = Date.now()): RealtimeSnapshot | null {
    if (!this.snapshot) return null;
    if (now - this.snapshot.feedTime > config.rtStaleMs) return null;
    return this.snapshot;
  }

  status(now = Date.now()): RealtimeStatus {
    const fresh = this.current(now) !== null;
    let n = 0;
    if (this.snapshot) n = this.snapshot.trips.size;
    return {
      ok: fresh,
      lastSuccess: this.lastSuccess,
      feedTime: this.snapshot?.feedTime ?? null,
      error: fresh
        ? null
        : (this.lastError ??
          (this.snapshot ? 'Echtzeitdaten veraltet' : 'Noch keine Echtzeitdaten')),
      trips: n,
    };
  }

  /** Für Tests: Snapshot direkt setzen */
  inject(s: RealtimeSnapshot): void {
    this.snapshot = s;
    this.lastSuccess = Date.now();
  }
}
