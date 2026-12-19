/**
 * Mitfahrt-Erkennung und Stempelheft. Alles bleibt auf dem Gerät
 * (localStorage); der Standort wird nirgends hin gesendet.
 */
import { type Ride, RideDetector, matchRadius, metersBetween } from '@dl/shared';
import { liveStore } from '../live/store';
import { locationStore } from '../location';

const STAMP_KEY = 'dl.stamps.v1';
const AUTO_KEY = 'dl.ride.auto';

export interface Stamp {
  first: number;
  last: number;
  rides: number;
}

export interface RideView {
  ride: (Ride & { lineId: string; headsign: string }) | null;
  stamps: Record<string, Stamp>;
  /** zuletzt neu gestempelte Linie (für die kurze Einblendung) */
  fresh: { lineId: string; at: number; first: boolean } | null;
  auto: boolean;
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* gesperrt: läuft ohne Speichern */
  }
}

const detector = new RideDetector();
let view: RideView = {
  ride: null,
  stamps: load<Record<string, Stamp>>(STAMP_KEY, {}),
  fresh: null,
  auto: load<boolean>(AUTO_KEY, false),
};
const listeners = new Set<() => void>();
function set(patch: Partial<RideView>): void {
  view = { ...view, ...patch };
  for (const l of listeners) l();
}

function vehicleInfo(id: string): { lineId: string; headsign: string } | null {
  const v = liveStore.vehicles.get(id);
  return v ? { lineId: v.data.lineId, headsign: v.data.headsign } : null;
}

let lastFixT = 0;
function onFix(): void {
  const fix = locationStore.fix;
  if (!fix || fix.t === lastFixT || fix.acc > 80) return;
  lastFixT = fix.t;
  // Fahrzeugpositionen zum Zeitpunkt der Meldung
  const tServer = liveStore.serverNow() - (Date.now() - fix.t);
  const radius = matchRadius(fix.acc);
  const near: { id: string; d: number }[] = [];
  for (const [id, v] of liveStore.vehicles) {
    const p = liveStore.position(v, tServer);
    const d = metersBetween([fix.lon, fix.lat], p);
    if (d <= radius) near.push({ id, d });
  }
  const events = detector.push({ t: fix.t, pos: [fix.lon, fix.lat], acc: fix.acc, near });
  handle(events);
}

function handle(events: ReturnType<RideDetector['push']>): void {
  for (const e of events) {
    if (e.type === 'start') {
      const info = vehicleInfo(e.vehicleId);
      if (info && detector.ride) set({ ride: { ...detector.ride, ...info } });
      else detector.ignore(e.vehicleId);
    } else if (e.type === 'end') {
      set({ ride: null });
    } else if (e.type === 'stamp') {
      const info = view.ride ?? vehicleInfo(e.vehicleId);
      if (!info) continue;
      const now = Date.now();
      const old = view.stamps[info.lineId];
      const stamps = {
        ...view.stamps,
        [info.lineId]: { first: old?.first ?? now, last: now, rides: (old?.rides ?? 0) + 1 },
      };
      save(STAMP_KEY, stamps);
      set({ stamps, fresh: { lineId: info.lineId, at: now, first: !old } });
    }
  }
  if (view.ride && detector.ride) set({ ride: { ...view.ride, ...detector.ride } });
}

locationStore.subscribe(onFix);
// beim Start automatisch erkennen, wenn so eingestellt
if (view.auto) locationStore.start();

export const rideStore = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => view,
  /** „Nicht in dieser Bahn“ */
  dismiss() {
    if (view.ride) handle(detector.ignore(view.ride.vehicleId));
  },
  clearFresh() {
    set({ fresh: null });
  },
  setAuto(on: boolean) {
    save(AUTO_KEY, on);
    set({ auto: on });
    if (on) locationStore.start();
  },
  resetStamps() {
    save(STAMP_KEY, {});
    set({ stamps: {} });
  },
};
