/**
 * Zentrale Laufzeitkomponente: hält Fahrplanmodell, Echtzeit und TLMS und
 * erzeugt die Live-Snapshots für alle verbundenen Clients.
 */
import { existsSync } from 'node:fs';
import type { LiveSnapshot, LiveStatus, Meta } from '@dl/shared';
import { config } from './config.js';
import { buildVehicles, departures, lineSchema, vehicleDetail } from './core/live.js';
import { reachFrom } from './core/reach.js';
import { type Model, loadModel } from './core/model.js';
import { buildMeta, buildNetwork, scheduleStatus } from './core/views.js';
import { paths, scheduleDaily, updateSchedule } from './gtfs/updater.js';
import { RealtimePoller } from './rt/realtime.js';
import { TlmsClient } from './rt/tlms.js';
import { errMsg } from './util/http.js';
import { log } from './util/log.js';

export { ATTRIBUTION } from './core/views.js';

export class LiveService {
  model: Model | null = null;
  private modelError: string | null = null;
  readonly rt: RealtimePoller;
  readonly tlms = new TlmsClient();
  private tlmsSubscribers = 0;
  private networkCache: { etag: string; body: string } | null = null;
  private timers: NodeJS.Timeout[] = [];

  constructor() {
    this.rt = new RealtimePoller(() => false);
  }

  async start(opts: { updateOnStart?: boolean; realtime?: boolean } = {}): Promise<void> {
    if (existsSync(paths.db())) this.reload();
    if (opts.realtime !== false) this.rt.start();
    if (config.tlmsEnabledByDefault) this.tlmsSubscribers++;
    this.syncTlms();
    if (opts.updateOnStart !== false) {
      // Im Hintergrund: beim ersten Start wird hier der Auszug gebaut
      void updateSchedule()
        .then((r) => {
          log.info(r.message);
          if (r.rebuilt || !this.model) this.reload();
        })
        .catch((err: unknown) => {
          this.modelError = `Fahrplanimport fehlgeschlagen: ${errMsg(err)}`;
          log.error(this.modelError);
        });
      this.timers.push(scheduleDaily(() => this.reload()));
    }
  }

  stop(): void {
    this.rt.stop();
    this.tlms.setEnabled(false);
    for (const t of this.timers) clearInterval(t);
  }

  reload(file = paths.db()): void {
    try {
      const t0 = Date.now();
      const m = loadModel(file);
      this.model = m;
      this.modelError = null;
      this.networkCache = null;
      this.rt.setFilter((id) => m.trips.has(id));
      log.info(
        `Fahrplan geladen: ${m.trips.size} Fahrten, ${m.stations.length} Haltestellen (${Date.now() - t0} ms)`,
      );
    } catch (err) {
      this.modelError = `Fahrplan konnte nicht geladen werden: ${errMsg(err)}`;
      log.error(this.modelError);
    }
  }

  /** Nur für Tests */
  setModel(m: Model): void {
    this.model = m;
    this.rt.setFilter((id) => m.trips.has(id));
  }

  // ---------- TLMS ----------

  subscribeTlms(): () => void {
    this.tlmsSubscribers++;
    this.syncTlms();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.tlmsSubscribers--;
      this.syncTlms();
    };
  }

  private syncTlms(): void {
    this.tlms.setEnabled(this.tlmsSubscribers > 0);
  }

  // ---------- Abfragen ----------

  status(now = Date.now()): LiveStatus {
    const m = this.model;
    const rt = this.rt.status(now);
    const tl = this.tlms.status(now);
    return {
      schedule: scheduleStatus(
        m,
        now,
        config.timezone,
        this.modelError ?? 'Fahrplan wird geladen …',
      ),
      realtime: {
        ok: rt.ok,
        updatedAt: rt.feedTime,
        message: rt.error ?? undefined,
        tripsWithRealtime: rt.trips,
      },
      tlms: {
        ok: tl.connected && tl.vehicles > 0,
        enabled: tl.enabled,
        updatedAt: tl.lastMessage,
        message: tl.error ?? undefined,
        vehicles: tl.vehicles,
      },
    };
  }

  snapshot(now = Date.now(), withTlms = false): LiveSnapshot {
    const m = this.model;
    const status = this.status(now);
    const vehicles =
      m && status.schedule.ok
        ? buildVehicles(m, this.rt.current(now), now, {
            tz: config.timezone,
            trackStepMs: config.trackStepMs,
            trackHorizonMs: config.trackHorizonMs,
            tlms: withTlms ? this.tlms.current(now) : undefined,
          })
        : [];
    return { serverTime: now, trackStart: now, trackStep: config.trackStepMs, vehicles, status };
  }

  meta(): Meta | null {
    return this.model ? buildMeta(this.model) : null;
  }

  vehicle(id: string, now = Date.now()) {
    return this.model
      ? vehicleDetail(this.model, this.rt.current(now), id, now, config.timezone)
      : null;
  }

  lineSchema(lineId: string, now = Date.now()) {
    return this.model
      ? lineSchema(this.model, this.rt.current(now), lineId, now, config.timezone)
      : null;
  }

  reach(origin: [number, number], maxMin: number, now = Date.now()) {
    return this.model
      ? reachFrom(this.model, this.rt.current(now), origin, now, maxMin, config.timezone)
      : null;
  }

  departures(stationId: string, now = Date.now(), limit = 30) {
    return this.model
      ? departures(this.model, this.rt.current(now), stationId, now, config.timezone, 90, limit)
      : null;
  }

  /** Liniennetz als GeoJSON (zwischengespeichert, mit ETag) */
  network(): { etag: string; body: string } | null {
    const m = this.model;
    if (!m) return null;
    if (this.networkCache) return this.networkCache;
    const fc = buildNetwork(m);
    const body = JSON.stringify(fc);
    this.networkCache = { etag: `"net-${m.importedAt}-${fc.features.length}"`, body };
    return this.networkCache;
  }
}
