/**
 * Live-Verbindung (Server-Sent Events) und Animationszustand der Fahrzeuge.
 *
 * Der Server schickt alle ~5 s je Fahrzeug einen kurzen "Track": Positionen
 * für die nächsten 12 s im Sekundenabstand entlang der echten Strecke. Der
 * Client interpoliert dazwischen mit 60 fps. Kommt ein neuer Track, wird über
 * 0,8 s weich vom alten zum neuen übergeblendet (z. B. bei neuer Verspätung).
 */
import type { LiveSnapshot, LiveStatus, LiveVehicle } from '@dl/shared';
import { decodeTrack } from '@dl/shared';
import { LOCAL, localEngine } from '../local/engine';

export interface AnimatedVehicle {
  data: LiveVehicle;
  track: [number, number][];
  start: number; // Serverzeit des ersten Punkts
  step: number;
  prev: { track: [number, number][]; start: number; step: number } | null;
  blendStart: number;
  bearing: number;
}

export type ConnectionState = 'connecting' | 'open' | 'lost';

export interface StoreState {
  connection: ConnectionState;
  status: LiveStatus | null;
  lastSnapshot: number | null;
  vehicleCount: number;
  /** Fehlertext, falls der Fahrplan (Handy-Version) nicht geladen werden kann */
  error?: string;
  /** wird bei jedem Snapshot erhöht – für React-Abhängigkeiten */
  version: number;
}

const BLEND_MS = 800;
/** Ohne neue Daten länger als das gilt die Verbindung als unterbrochen */
export const STALE_AFTER_MS = 20_000;

function lerp(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function sample(
  track: [number, number][],
  start: number,
  step: number,
  t: number,
): [number, number] {
  if (!track.length) return [0, 0];
  const f = (t - start) / step;
  if (f <= 0) return track[0]!;
  const i = Math.floor(f);
  if (i >= track.length - 1) return track[track.length - 1]!;
  return lerp(track[i]!, track[i + 1]!, f - i);
}

export function smoothstep(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}

export class LiveStore {
  readonly vehicles = new Map<string, AnimatedVehicle>();
  private state: StoreState = {
    connection: 'connecting',
    status: null,
    lastSnapshot: null,
    vehicleCount: 0,
    version: 0,
  };
  private listeners = new Set<() => void>();
  private es: EventSource | null = null;
  private clockOffset = 0; // Serverzeit − Clientzeit
  private watchdog: number | null = null;
  private tlms = false;

  connect(tlms: boolean): void {
    this.tlms = tlms;
    this.es?.close();
    if (LOCAL) {
      localEngine.setTlms(tlms);
      this.set({ connection: this.state.lastSnapshot ? this.state.connection : 'connecting' });
      localEngine.start(
        (s) => this.ingest(s),
        (msg) => this.set({ connection: 'lost', error: msg }),
      );
      return;
    }
    const es = new EventSource(`/api/live${tlms ? '?tlms=1' : ''}`);
    this.es = es;
    this.set({ connection: this.state.lastSnapshot ? this.state.connection : 'connecting' });
    es.addEventListener('snapshot', (ev) => {
      try {
        this.ingest(JSON.parse((ev as MessageEvent<string>).data) as LiveSnapshot);
      } catch (err) {
        console.error('Snapshot konnte nicht gelesen werden', err);
      }
    });
    es.onerror = () => {
      // EventSource verbindet sich selbst neu; wir merken uns nur den Zustand
      if (this.state.lastSnapshot && Date.now() - this.state.lastSnapshot > STALE_AFTER_MS) {
        this.set({ connection: 'lost' });
      }
    };
    if (this.watchdog === null) {
      this.watchdog = window.setInterval(() => {
        const last = this.state.lastSnapshot;
        if (last && Date.now() - last > STALE_AFTER_MS && this.state.connection !== 'lost') {
          this.set({ connection: 'lost' });
        }
      }, 2000);
    }
  }

  setTlms(on: boolean): void {
    if (on === this.tlms) return;
    if (LOCAL) {
      this.tlms = on;
      localEngine.setTlms(on);
    } else this.connect(on);
  }

  /** Nach Pause (App im Hintergrund) neu verbinden, ohne Fehlermeldung zu zeigen */
  resume(tlms: boolean): void {
    this.set({ connection: 'connecting' });
    this.connect(tlms);
  }

  disconnect(): void {
    if (LOCAL) localEngine.stop();
    this.es?.close();
    this.es = null;
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.watchdog = null;
  }

  /** Aktuelle Serverzeit, geschätzt */
  serverNow(): number {
    return Date.now() + this.clockOffset;
  }

  ingest(s: LiveSnapshot): void {
    const recv = Date.now();
    const offset = s.serverTime - recv;
    // Uhrabgleich leicht geglättet, Sprünge > 5 s sofort übernehmen
    this.clockOffset =
      this.state.lastSnapshot === null || Math.abs(offset - this.clockOffset) > 5000
        ? offset
        : this.clockOffset * 0.7 + offset * 0.3;
    const now = this.serverNow();
    const seen = new Set<string>();
    for (const v of s.vehicles) {
      seen.add(v.id);
      const track = decodeTrack(v.track);
      const existing = this.vehicles.get(v.id);
      if (existing) {
        existing.prev = { track: existing.track, start: existing.start, step: existing.step };
        existing.track = track;
        existing.start = s.trackStart;
        existing.step = s.trackStep;
        existing.blendStart = now;
        existing.data = v;
        existing.bearing = v.bearing;
      } else {
        this.vehicles.set(v.id, {
          data: v,
          track,
          start: s.trackStart,
          step: s.trackStep,
          prev: null,
          blendStart: 0,
          bearing: v.bearing,
        });
      }
    }
    for (const id of this.vehicles.keys()) if (!seen.has(id)) this.vehicles.delete(id);
    this.set({
      connection: 'open',
      error: undefined,
      status: s.status,
      lastSnapshot: recv,
      vehicleCount: s.vehicles.length,
      version: this.state.version + 1,
    });
  }

  /** Position eines Fahrzeugs zum (Server-)Zeitpunkt t */
  position(v: AnimatedVehicle, t: number): [number, number] {
    const cur = sample(v.track, v.start, v.step, t);
    if (v.prev && t - v.blendStart < BLEND_MS) {
      const old = sample(v.prev.track, v.prev.start, v.prev.step, t);
      return lerp(old, cur, smoothstep((t - v.blendStart) / BLEND_MS));
    }
    v.prev = null;
    return cur;
  }

  /** Ist der Track des Fahrzeugs aufgebraucht (keine frischen Daten)? */
  isStale(v: AnimatedVehicle, t: number): boolean {
    return t > v.start + v.step * (v.track.length - 1) + 8000;
  }

  // ---- React-Anbindung ----
  getState = (): StoreState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private set(patch: Partial<StoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}

export const liveStore = new LiveStore();
