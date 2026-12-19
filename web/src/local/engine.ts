/**
 * Handy-Version ohne Server: steuert den Fahrplan-Worker und holt den
 * GTFS-RT-Feed. Der Feed sendet keine CORS-Header – im Browser ist er daher
 * nicht abrufbar. Die Android-App reicht ihn nativ durch (DresdenLiveApp).
 */
import type {
  LineSchema,
  LiveSnapshot,
  ReachResult,
  StopDepartures,
  VehicleDetail,
} from '@dl/shared';
import { nativeApp } from '../native';
import type { WorkerRequest, WorkerResponse } from './protocol';

export const LOCAL = import.meta.env.VITE_BACKEND === 'local';
export const DATA_URL = `${import.meta.env.BASE_URL}data/`;
/** Eigener Echtzeit-Proxy (siehe proxy/), damit es auch im Browser Echtzeit gibt */
const RT_PROXY = (import.meta.env.VITE_RT_URL as string | undefined) || '';
const RT_URL = RT_PROXY || 'https://realtime.gtfs.de/realtime-free.pb';
const SNAPSHOT_MS = 5_000;
const TLMS_URL =
  (import.meta.env.VITE_TLMS_URL as string | undefined) || 'wss://socket.tlm.solutions';

/** Echtzeit, wenn die App den Feed durchreicht oder ein Proxy eingerichtet ist */
const viaApp = (): boolean => !!nativeApp?.hasRealtimeProxy?.();
export const realtimeSupported = (): boolean => viaApp() || !!RT_PROXY;

let versionPromise: Promise<string> | null = null;
/**
 * Stand des Fahrplanexports (klein, immer frisch abgefragt). Alle anderen
 * Datendateien werden mit ?v=<Stand> geladen und können daher ohne Netz aus
 * dem Cache kommen – der Start wartet nicht auf große Downloads.
 */
export function dataVersion(): Promise<string> {
  if (!versionPromise) {
    versionPromise = fetch(`${DATA_URL}version.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((v: { exportedAt?: number }) => String(v.exportedAt ?? '0'))
      .catch(() => {
        versionPromise = null; // beim nächsten Mal neu versuchen
        return 'offline';
      });
  }
  return versionPromise;
}

/** Datei aus dem Export, versioniert */
export async function dataUrl(name: string): Promise<string> {
  const v = await dataVersion();
  return v === 'offline' ? `${DATA_URL}${name}` : `${DATA_URL}${name}?v=${v}`;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

class LocalEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private snapTimer: number | null = null;
  private rtTimer: number | null = null;
  private rtAbort: AbortController | null = null;
  private rtIntervalS = 60;
  /** hat der Worker schon einen Feed? Sonst vollständig anfordern (kein 204) */
  private haveRt = false;
  /** ETag des Proxys (Browser): unveränderte Feeds kommen als 304 */
  private etag: string | null = null;
  private onSnapshot: ((s: LiveSnapshot) => void) | null = null;
  private networkListeners = new Set<(n: GeoJSON.FeatureCollection) => void>();
  private network: GeoJSON.FeatureCollection | null = null;

  currentNetwork(): GeoJSON.FeatureCollection | null {
    return this.network;
  }

  /** Meldet das verfeinerte Liniennetz (sobald der Worker es berechnet hat) */
  onNetwork(cb: (n: GeoJSON.FeatureCollection) => void): () => void {
    this.networkListeners.add(cb);
    if (this.network) cb(this.network);
    return () => this.networkListeners.delete(cb);
  }

  private ensure(): Promise<void> {
    if (this.ready) return this.ready;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    this.ready = new Promise<void>((resolve, reject) => {
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.type === 'ready') {
          console.info(`Fahrplan geladen: ${msg.trips} Fahrten (${msg.ms} ms)`);
          // App ab 2.1: Feed schon nativ auf unsere Fahrten filtern
          try {
            nativeApp?.setRealtimeTrips?.(msg.tripIds);
          } catch {
            /* ältere App */
          }
          resolve();
        } else if (msg.type === 'initError') {
          reject(new Error(msg.message));
        } else if (msg.type === 'network') {
          console.info(`Liniennetz der Stadt: ${msg.info}`);
          this.network = msg.network as GeoJSON.FeatureCollection;
          for (const l of this.networkListeners) l(this.network);
        } else if (msg.type === 'result') {
          this.pending.get(msg.id)?.resolve(msg.value);
          this.pending.delete(msg.id);
        }
      };
      w.onerror = (e) => reject(new Error(e.message || 'Worker-Fehler'));
    });
    // fehlgeschlagenen Start beim nächsten Aufruf neu versuchen
    this.ready.catch(() => {
      w.terminate();
      this.worker = null;
      this.ready = null;
    });
    void dataUrl('model.json').then(async (u) =>
      this.post({
        type: 'init',
        modelUrl: new URL(u, location.href).href,
        version: await dataVersion(),
        realtime: realtimeSupported(),
      }),
    );
    return this.ready;
  }

  private post(msg: WorkerRequest, transfer: Transferable[] = []): void {
    this.worker?.postMessage(msg, transfer);
  }

  private async call<T>(
    req:
      | { method: 'snapshot' }
      | { method: 'vehicle'; vehicleId: string }
      | { method: 'departures'; stopId: string }
      | { method: 'schema'; lineId: string }
      | { method: 'reach'; origin: [number, number]; maxMin: number },
  ): Promise<T> {
    await this.ensure();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.post({ type: 'call', id, now: Date.now(), ...req } as WorkerRequest);
    });
  }

  vehicle = (id: string) => this.call<VehicleDetail | null>({ method: 'vehicle', vehicleId: id });
  reach = (origin: [number, number], maxMin: number) =>
    this.call<ReachResult | null>({ method: 'reach', origin, maxMin });
  schema = (lineId: string) => this.call<LineSchema | null>({ method: 'schema', lineId });
  departures = (stopId: string) =>
    this.call<StopDepartures | null>({ method: 'departures', stopId });

  /** Startet Snapshots (alle 5 s) und Echtzeitabruf; Fehler → onError */
  start(onSnapshot: (s: LiveSnapshot) => void, onError: (msg: string) => void): void {
    this.stop();
    this.onSnapshot = onSnapshot;
    const tick = async () => {
      try {
        const s = await this.call<LiveSnapshot>({ method: 'snapshot' });
        if (this.onSnapshot === onSnapshot) onSnapshot(s);
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      }
    };
    void tick();
    this.snapTimer = window.setInterval(() => void tick(), SNAPSHOT_MS);
    this.scheduleRt(0);
  }

  stop(): void {
    this.onSnapshot = null;
    if (this.snapTimer !== null) clearInterval(this.snapTimer);
    if (this.rtTimer !== null) clearTimeout(this.rtTimer);
    this.snapTimer = this.rtTimer = null;
    this.rtAbort?.abort();
  }

  private tlmsOn = false;
  /** TLMS (Funkdaten der Straßenbahnen) ein/aus – Verbindung baut der Worker auf */
  setTlms(on: boolean): void {
    this.tlmsOn = on;
    if (on) void this.ensure().then(() => this.sendTlms());
    else this.sendTlms();
  }
  private sendTlms(): void {
    this.post({ type: 'tlms', on: this.tlmsOn, url: TLMS_URL });
  }

  /** Abrufintervall in Sekunden; 0 = Echtzeit aus */
  setRtInterval(sec: number): void {
    const changed = sec !== this.rtIntervalS;
    this.rtIntervalS = sec;
    if (changed && this.onSnapshot) this.scheduleRt(sec === 0 ? -1 : 0);
  }

  private scheduleRt(delayMs: number): void {
    if (this.rtTimer !== null) clearTimeout(this.rtTimer);
    this.rtTimer = null;
    if (delayMs < 0 || this.rtIntervalS === 0 || !realtimeSupported()) {
      if (this.rtIntervalS === 0 && realtimeSupported())
        this.post({ type: 'rtError', message: 'Echtzeit ausgeschaltet (Einstellungen)' });
      return;
    }
    this.rtTimer = window.setTimeout(() => void this.fetchRt(), delayMs);
  }

  private async fetchRt(): Promise<void> {
    this.rtAbort?.abort();
    const ac = new AbortController();
    this.rtAbort = ac;
    try {
      await this.ensure();
      const proxy = !viaApp() && !!RT_PROXY;
      const url =
        this.haveRt || proxy ? RT_URL : `${RT_URL}${RT_URL.includes('?') ? '&' : '?'}full=1`;
      const headers: Record<string, string> = {};
      if (proxy && this.haveRt && this.etag) headers['If-None-Match'] = this.etag;
      const res = await fetch(url, { cache: 'no-store', signal: ac.signal, headers });
      const fetchedAt = Date.now();
      if (proxy && res.ok) this.etag = res.headers.get('ETag');
      if (res.status === 204 || res.status === 304) {
        this.post({ type: 'rtUnchanged', fetchedAt });
      } else if (res.ok) {
        const buf = await res.arrayBuffer();
        this.post({ type: 'rt', buf, fetchedAt }, [buf]);
        this.haveRt = true;
      } else {
        this.post({ type: 'rtError', message: `Echtzeit-Feed: HTTP ${res.status}` });
      }
    } catch (err) {
      if (!ac.signal.aborted)
        this.post({
          type: 'rtError',
          message: `Echtzeit nicht erreichbar${err instanceof Error ? ` (${err.message})` : ''}`,
        });
    } finally {
      if (!ac.signal.aborted && this.onSnapshot) this.scheduleRt(this.rtIntervalS * 1000);
    }
  }
}

export const localEngine = new LocalEngine();
