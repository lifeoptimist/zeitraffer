/**
 * Zentrale Laufzeitkomponente: hält Fahrplanmodell, Echtzeit und TLMS und
 * erzeugt die Live-Snapshots für alle verbundenen Clients.
 */
import { existsSync } from 'node:fs';
import type { LiveSnapshot, LiveStatus, Meta } from '@dl/shared';
import { config } from './config.js';
import { buildVehicles, departures, vehicleDetail } from './core/live.js';
import { type Model, loadModel } from './core/model.js';
import { localDateOf } from './core/time.js';
import { paths, scheduleDaily, updateSchedule } from './gtfs/updater.js';
import { simplify, toLonLat, toXY } from './geo/geo.js';
import { RealtimePoller } from './rt/realtime.js';
import { TlmsClient } from './rt/tlms.js';
import { errMsg } from './util/http.js';
import { log } from './util/log.js';

export const ATTRIBUTION = [
  'Fahrplan: DELFI e.V. via gtfs.de',
  'Echtzeit: gtfs.de (CC BY-SA 4.0), VVO (DL-DE->BY-2.0)',
  'Liniennetz & Haltestellen: Landeshauptstadt Dresden',
];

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
    let scheduleOk = false;
    let scheduleMsg: string | undefined;
    if (!m) {
      scheduleMsg = this.modelError ?? 'Fahrplan wird geladen …';
    } else {
      const today = localDateOf(now, config.timezone);
      if (m.validUntil && today > m.validUntil)
        scheduleMsg = 'Fahrplan abgelaufen – Aktualisierung fehlgeschlagen';
      else scheduleOk = true;
    }
    return {
      schedule: {
        ok: scheduleOk,
        updatedAt: m?.importedAt ?? null,
        message: scheduleMsg,
        version: m?.version ?? undefined,
        validUntil: m?.validUntil ? String(m.validUntil) : undefined,
      },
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
    const m = this.model;
    if (!m) return null;
    return {
      lines: [...m.routes.values()].sort((a, b) => a.sort - b.sort),
      stops: m.stations,
      scheduleVersion: m.version,
      attribution: ATTRIBUTION,
    };
  }

  vehicle(id: string, now = Date.now()) {
    return this.model
      ? vehicleDetail(this.model, this.rt.current(now), id, now, config.timezone)
      : null;
  }

  departures(stationId: string, now = Date.now(), limit = 30) {
    return this.model
      ? departures(this.model, this.rt.current(now), stationId, now, config.timezone, 90, limit)
      : null;
  }

  /**
   * Liniennetz als GeoJSON. Je Linie nur die häufigen Fahrtvarianten
   * (≥ 10 % der Fahrten der Linie), vereinfacht auf 2 m.
   */
  network(): { etag: string; body: string } | null {
    const m = this.model;
    if (!m) return null;
    if (this.networkCache) return this.networkCache;
    const counts = new Map<number, number>();
    const byRoute = new Map<string, number>();
    for (const t of m.tripList) {
      counts.set(t.pattern.id, (counts.get(t.pattern.id) ?? 0) + 1);
    }
    const patterns = new Map<number, (typeof m.tripList)[number]['pattern']>();
    for (const t of m.tripList) patterns.set(t.pattern.id, t.pattern);
    for (const [pid, n] of counts) {
      const r = patterns.get(pid)!.routeId;
      byRoute.set(r, Math.max(byRoute.get(r) ?? 0, n));
    }
    const features: object[] = [];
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
    const body = JSON.stringify({ type: 'FeatureCollection', features });
    this.networkCache = { etag: `"net-${m.importedAt}-${features.length}"`, body };
    return this.networkCache;
  }
}
