/**
 * Standort des Geräts (nur lokal, wird nirgends hin gesendet). In der
 * Android-App kommt er nativ, im Browser über die Geolocation-API.
 * Hält die letzten Minuten als Verlauf (für die Mitfahrt-Erkennung).
 */
import { nativeApp } from './native';

export interface Fix {
  lon: number;
  lat: number;
  /** Genauigkeit in Metern (falls bekannt) */
  acc: number;
  t: number;
}

export type LocationError = 'denied' | 'off' | 'unavailable' | 'unsupported';

const HISTORY_MS = 4 * 60_000;

class LocationStore {
  fix: Fix | null = null;
  history: Fix[] = [];
  running = false;
  private listeners = new Set<() => void>();
  private errorListeners = new Set<(e: LocationError) => void>();
  private watchId: number | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getFix = () => this.fix;

  onError(fn: (e: LocationError) => void): () => void {
    this.errorListeners.add(fn);
    return () => this.errorListeners.delete(fn);
  }

  private push(lon: number, lat: number, acc: number): void {
    const t = Date.now();
    this.fix = { lon, lat, acc, t };
    this.history.push(this.fix);
    while (this.history.length && t - this.history[0]!.t > HISTORY_MS) this.history.shift();
    for (const l of this.listeners) l();
  }

  private fail(e: LocationError): void {
    this.running = false;
    for (const l of this.errorListeners) l(e);
  }

  /** Startet die laufende Standortbestimmung (mehrfacher Aufruf schadet nicht) */
  start(): void {
    if (this.running) return;
    this.running = true;
    if (nativeApp?.startLocation) {
      window.dlNativeLocation = (lon, lat, acc) => this.push(lon, lat, acc ?? 50);
      window.dlNativeLocationError = (code) => this.fail(code);
      nativeApp.startLocation();
      return;
    }
    if (!('geolocation' in navigator)) {
      this.fail('unsupported');
      return;
    }
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.push(p.coords.longitude, p.coords.latitude, p.coords.accuracy),
      (err) => {
        if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
        this.watchId = null;
        this.fail(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
  }
}

export const locationStore = new LocationStore();

/** Entfernung in Metern (für kurze Strecken genau genug) */
export function distanceM(a: [number, number], b: [number, number]): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  const dx = (b[0] - a[0]) * 111_320 * k;
  const dy = (b[1] - a[1]) * 110_540;
  return Math.hypot(dx, dy);
}

/** Gehgeschwindigkeit (m/s) und Umwegfaktor gegenüber der Luftlinie */
export const WALK_SPEED = 1.3;
export const DETOUR = 1.3;

export function walkSeconds(distance: number): number {
  return (distance * DETOUR) / WALK_SPEED;
}

export type WalkVerdict =
  { kind: 'relaxed'; leaveInMin: number } | { kind: 'go' } | { kind: 'hurry' } | { kind: 'missed' };

/**
 * „Schaffe ich die Bahn?“: Zeitpuffer bis zur Abfahrt minus Gehzeit.
 * Zügig gehen heißt etwa 40 % schneller als normal.
 */
export function walkVerdict(secondsUntilDeparture: number, walkSec: number): WalkVerdict {
  const slack = secondsUntilDeparture - walkSec;
  if (slack >= 120) return { kind: 'relaxed', leaveInMin: Math.floor(slack / 60) };
  if (slack >= 0) return { kind: 'go' };
  if (secondsUntilDeparture >= walkSec / 1.4) return { kind: 'hurry' };
  return { kind: 'missed' };
}
