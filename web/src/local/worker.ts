/// <reference lib="webworker" />
/**
 * Fahrplan-Worker der Handy-Version: übernimmt die Rolle des Servers.
 * Lädt den kompakten Fahrplan (model.json), dekodiert den GTFS-RT-Feed und
 * berechnet Fahrzeugpositionen – alles mit demselben Kern wie der Server.
 */
import type { LiveSnapshot, LiveStatus } from '@dl/shared';
import { buildVehicles, departures, vehicleDetail } from '../../../server/src/core/live';
import { type Model, type RawModel, fromRaw } from '../../../server/src/core/modelData';
import { applyCityData } from '../../../server/src/core/cityShapes';
import { buildNetwork, scheduleStatus } from '../../../server/src/core/views';
import { type RealtimeSnapshot, decodeFeed } from '../../../server/src/rt/decode';
import { loadCityNet } from './city';
import type { WorkerRequest, WorkerResponse } from './protocol';

const TZ = 'Europe/Berlin';
const TRACK_STEP = 1000;
const TRACK_HORIZON = 12_000;
/** Ab diesem Alter gilt Echtzeit als veraltet (wie Server) */
const RT_STALE_MS = 4 * 60_000;

declare const self: DedicatedWorkerGlobalScope;

let model: Model | null = null;
let modelError: string | null = null;
let rt: RealtimeSnapshot | null = null;
let rtFetchedAt: number | null = null;
let rtError: string | null = null;
/** Im Browser ohne App ist der Echtzeit-Feed nicht abrufbar (kein CORS) */
let rtUnsupported = false;

function post(msg: WorkerResponse): void {
  self.postMessage(msg);
}

function currentRt(now: number): RealtimeSnapshot | null {
  return rt && rtFetchedAt !== null && now - rtFetchedAt < RT_STALE_MS ? rt : null;
}

function status(now: number): LiveStatus {
  const fresh = currentRt(now);
  return {
    schedule: scheduleStatus(model, now, TZ, modelError ?? 'Fahrplan wird geladen …'),
    realtime: {
      ok: fresh !== null,
      unsupported: rtUnsupported || undefined,
      updatedAt: rt?.feedTime ?? null,
      message: fresh
        ? undefined
        : rtUnsupported
          ? 'Echtzeit nur in der Android-App'
          : (rtError ?? (rt ? 'Echtzeitdaten veraltet' : 'Noch keine Echtzeitdaten')),
      tripsWithRealtime: fresh?.trips.size ?? 0,
    },
    tlms: { ok: false, enabled: false, updatedAt: null },
  };
}

function snapshot(now: number): LiveSnapshot {
  const st = status(now);
  const vehicles =
    model && st.schedule.ok
      ? buildVehicles(model, currentRt(now), now, {
          tz: TZ,
          trackStepMs: TRACK_STEP,
          trackHorizonMs: TRACK_HORIZON,
        })
      : [];
  return { serverTime: now, trackStart: now, trackStep: TRACK_STEP, vehicles, status: st };
}

async function init(url: string): Promise<void> {
  try {
    const t0 = performance.now();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Fahrplan nicht abrufbar (HTTP ${res.status})`);
    const m = fromRaw((await res.json()) as RawModel);
    model = m;
    modelError = null;
    post({ type: 'ready', trips: m.trips.size, ms: Math.round(performance.now() - t0) });
    // Öffentlicher Export: Straßenbahn/Bus nur als Luftlinie → Liniennetz der Stadt nachladen
    const cityShapesMissing = !m.tripList.some(
      (t) => m.routes.get(t.routeId)?.mode !== 'sbahn' && t.pattern.quality !== 'approx',
    );
    if (cityShapesMissing) void refineWithCityNet(m);
  } catch (err) {
    modelError = err instanceof Error ? err.message : String(err);
    post({ type: 'initError', message: modelError });
  }
}

/** Echte Streckenverläufe aus dem Liniennetz der Stadt nachrechnen */
async function refineWithCityNet(m: Model): Promise<void> {
  const city = await loadCityNet();
  if (!city) return;
  const t0 = performance.now();
  const stats = applyCityData(m, city);
  post({
    type: 'network',
    network: buildNetwork(m),
    info: `${stats.patterns} Verläufe, ${stats.platforms} Steige (${Math.round(performance.now() - t0)} ms)`,
  });
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'init':
      rtUnsupported = !msg.realtime;
      void init(msg.modelUrl);
      break;
    case 'rtUnchanged':
      if (rt) rtFetchedAt = msg.fetchedAt;
      rtError = null;
      break;
    case 'rt': {
      const m = model;
      if (!m) break;
      try {
        rt = decodeFeed(new Uint8Array(msg.buf), (id) => m.trips.has(id));
        rtFetchedAt = msg.fetchedAt;
        rtError = null;
      } catch (err) {
        rtError = `Echtzeit unlesbar: ${err instanceof Error ? err.message : String(err)}`;
      }
      break;
    }
    case 'rtError':
      rtError = msg.message;
      break;
    case 'call': {
      let value: unknown = null;
      if (msg.method === 'snapshot') value = snapshot(msg.now);
      else if (model && msg.method === 'vehicle')
        value = vehicleDetail(model, currentRt(msg.now), msg.vehicleId, msg.now, TZ);
      else if (model && msg.method === 'departures')
        value = departures(model, currentRt(msg.now), msg.stopId, msg.now, TZ, 90, 30);
      post({ type: 'result', id: msg.id, value } as WorkerResponse);
      break;
    }
  }
};
