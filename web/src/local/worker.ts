/// <reference lib="webworker" />
/**
 * Fahrplan-Worker der Handy-Version: übernimmt die Rolle des Servers.
 * Lädt den kompakten Fahrplan (model.json), dekodiert den GTFS-RT-Feed und
 * berechnet Fahrzeugpositionen – alles mit demselben Kern wie der Server.
 */
import type { LiveSnapshot, LiveStatus } from '@dl/shared';
import {
  buildVehicles,
  departures,
  lineSchema,
  vehicleDetail,
} from '../../../server/src/core/live';
import { reachFrom } from '../../../server/src/core/reach';
import { type Model, type RawModel, fromRaw, toRaw } from '../../../server/src/core/modelData';
import { applyCityData } from '../../../server/src/core/cityShapes';
import { buildNetwork, scheduleStatus } from '../../../server/src/core/views';
import { type RealtimeSnapshot, decodeFeed } from '../../../server/src/rt/decode';
import { loadCityNet } from './city';
import type { TlmsPoint } from '../../../server/src/core/live';
import {
  DRESDEN_REGION,
  TLMS_MAX_AGE_MS,
  parseTlmsMessage,
} from '../../../server/src/rt/tlmsParse';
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

// ---------------- TLMS (Funktelegramme der Straßenbahnen, optional) ----------------

let tlmsOn = false;
let tlmsUrl = '';
let tlmsWs: WebSocket | null = null;
let tlmsError: string | null = null;
let tlmsLast: number | null = null;
let tlmsRetry = 5_000;
let tlmsTimer: ReturnType<typeof setTimeout> | undefined;
const tlmsPoints = new Map<string, TlmsPoint>();

function tlmsConnect(): void {
  if (!tlmsOn || tlmsWs) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(tlmsUrl);
  } catch (err) {
    tlmsError = err instanceof Error ? err.message : String(err);
    return;
  }
  tlmsWs = ws;
  ws.onopen = () => {
    tlmsError = null;
    tlmsRetry = 5_000;
    ws.send(JSON.stringify({ lines: [], regions: [DRESDEN_REGION] }));
  };
  ws.onmessage = (ev: MessageEvent) => {
    if (typeof ev.data !== 'string') return;
    const p = parseTlmsMessage(ev.data);
    if (!p) return;
    tlmsLast = Date.now();
    tlmsPoints.set(`${p.line}/${p.run ?? '?'}`, p);
  };
  ws.onerror = () => {
    tlmsError = 'Dienst nicht erreichbar';
  };
  ws.onclose = () => {
    tlmsWs = null;
    if (!tlmsOn) return;
    tlmsTimer = setTimeout(tlmsConnect, tlmsRetry);
    tlmsRetry = Math.min(tlmsRetry * 2, 5 * 60_000);
  };
}

function setTlms(on: boolean, url: string): void {
  tlmsUrl = url;
  if (on === tlmsOn) return;
  tlmsOn = on;
  clearTimeout(tlmsTimer);
  if (on) tlmsConnect();
  else {
    tlmsWs?.close();
    tlmsWs = null;
    tlmsPoints.clear();
    tlmsError = null;
  }
}

function tlmsCurrent(now: number): TlmsPoint[] {
  const out: TlmsPoint[] = [];
  for (const [k, p] of tlmsPoints) {
    if (now - p.time > TLMS_MAX_AGE_MS) tlmsPoints.delete(k);
    else out.push(p);
  }
  return out;
}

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
    tlms: {
      ok: tlmsOn && tlmsWs?.readyState === WebSocket.OPEN && tlmsCurrent(now).length > 0,
      enabled: tlmsOn,
      updatedAt: tlmsLast,
      vehicles: tlmsCurrent(now).length,
      message: tlmsOn
        ? (tlmsError ?? (tlmsWs?.readyState === WebSocket.OPEN ? 'Noch keine Daten' : 'Verbinde …'))
        : undefined,
    },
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
          tlms: tlmsOn ? tlmsCurrent(now) : undefined,
        })
      : [];
  return { serverTime: now, trackStart: now, trackStep: TRACK_STEP, vehicles, status: st };
}

// ---------------- Verfeinerter Fahrplan im Cache ----------------
// Das Nachrechnen mit dem Liniennetz der Stadt dauert auf dem Handy einige
// Sekunden. Das Ergebnis wird je Fahrplanstand gespeichert und beim nächsten
// Start direkt geladen.

const REFINED_CACHE = 'dl-refined-v1';
const REFINED_MAX_AGE = 7 * 86_400_000;
let dataVersion = '';

function refinedKey(v: string, cityAt: number): string {
  return `https://dresden-live.invalid/refined?v=${encodeURIComponent(v)}&city=${cityAt}`;
}

async function loadRefined(v: string): Promise<Model | null> {
  if (!v || v === 'offline') return null;
  try {
    const cache = await caches.open(REFINED_CACHE);
    for (const req of await cache.keys()) {
      const u = new URL(req.url);
      if (u.searchParams.get('v') !== v) continue;
      const at = Number(u.searchParams.get('city'));
      if (!(Date.now() - at < REFINED_MAX_AGE)) continue;
      const res = await cache.match(req);
      if (!res) continue;
      return fromRaw((await res.json()) as RawModel);
    }
  } catch {
    /* kein Cache Storage */
  }
  return null;
}

async function saveRefined(m: Model, v: string, cityAt: number): Promise<void> {
  if (!v || v === 'offline') return;
  try {
    const cache = await caches.open(REFINED_CACHE);
    for (const req of await cache.keys()) await cache.delete(req);
    await cache.put(refinedKey(v, cityAt), new Response(JSON.stringify(toRaw(m))));
  } catch {
    /* egal: dann wird beim nächsten Start neu gerechnet */
  }
}

async function init(url: string): Promise<void> {
  try {
    const t0 = performance.now();
    const cachedRefined = await loadRefined(dataVersion);
    let m: Model;
    if (cachedRefined) {
      m = cachedRefined;
    } else {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Fahrplan nicht abrufbar (HTTP ${res.status})`);
      m = fromRaw((await res.json()) as RawModel);
    }
    model = m;
    modelError = null;
    post({
      type: 'ready',
      trips: m.trips.size,
      ms: Math.round(performance.now() - t0),
      tripIds: [...m.trips.keys()].join('\n'),
    });
    // Öffentlicher Export: ohne Liniennetz der Stadt → hier nachladen und verfeinern
    const cityShapesMissing =
      m.cityData === false ||
      (m.cityData === undefined &&
        !m.tripList.some(
          (t) => m.routes.get(t.routeId)?.mode !== 'sbahn' && t.pattern.quality !== 'approx',
        ));
    if (cachedRefined)
      post({ type: 'network', network: buildNetwork(m), info: 'aus dem Zwischenspeicher' });
    else if (cityShapesMissing) void refineWithCityNet(m);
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
  void saveRefined(m, dataVersion, city.fetchedAt);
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
      dataVersion = msg.version;
      void init(msg.modelUrl);
      break;
    case 'tlms':
      setTlms(msg.on, msg.url);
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
      else if (model && msg.method === 'schema')
        value = lineSchema(model, currentRt(msg.now), msg.lineId, msg.now, TZ);
      else if (model && msg.method === 'reach')
        value = reachFrom(model, currentRt(msg.now), msg.origin, msg.now, msg.maxMin, TZ);
      post({ type: 'result', id: msg.id, value } as WorkerResponse);
      break;
    }
  }
};
