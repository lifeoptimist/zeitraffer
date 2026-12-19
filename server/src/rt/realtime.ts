/**
 * GTFS-RT-Poller für gtfs.de. Der Feed umfasst ganz Deutschland (~15 MB);
 * wir fragen daher höchstens alle 30 s an, nutzen gzip und ETag (304) und
 * behalten nur Fahrten aus dem DVB-Auszug.
 */
import { type RealtimeSnapshot, decodeFeed } from './decode.js';
import { config } from '../config.js';
import { Backoff, type Validators, errMsg, fetchBuffer } from '../util/http.js';
import { log } from '../util/log.js';

export { decodeFeed } from './decode.js';
export type { RealtimeSnapshot, TripRealtime } from './decode.js';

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
