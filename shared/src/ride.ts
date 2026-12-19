/**
 * „Ich sitze in dieser Bahn“: erkennt aus Standortmeldungen, in welchem
 * Fahrzeug man mitfährt. Rein funktional, ohne Browser-Abhängigkeiten.
 *
 * Idee: Ein Fahrzeug gilt als erkannt, wenn es über mindestens 25 s bei fast
 * allen Standortmeldungen in der Nähe war UND man sich dabei mindestens 150 m
 * bewegt hat (wer an der Haltestelle neben einer wartenden Bahn steht, fährt
 * nicht mit). Die Fahrt endet, wenn das Fahrzeug eine Weile nicht mehr in der
 * Nähe ist.
 */

export interface RideSample {
  t: number;
  pos: [number, number];
  /** Genauigkeit in Metern */
  acc: number;
  /** Fahrzeuge in der Nähe mit Abstand in Metern */
  near: { id: string; d: number }[];
}

export interface Ride {
  vehicleId: string;
  since: number;
  startPos: [number, number];
  lastMatch: number;
  /** schon gestempelt? */
  stamped: boolean;
}

export type RideEvent =
  | { type: 'start'; vehicleId: string }
  | { type: 'end'; vehicleId: string }
  | { type: 'stamp'; vehicleId: string };

export const RIDE_WINDOW_MS = 60_000;
export const RIDE_MIN_SPAN_MS = 25_000;
export const RIDE_MIN_MOVE_M = 150;
export const RIDE_LOST_MS = 45_000;
/** Stempel: mindestens so lange und so weit mitgefahren */
export const STAMP_MIN_MS = 90_000;
export const STAMP_MIN_M = 500;

/** Suchradius je nach Genauigkeit der Standortmeldung */
export function matchRadius(acc: number): number {
  return Math.min(90, Math.max(40, acc * 1.5));
}

export function metersBetween(a: [number, number], b: [number, number]): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((b[0] - a[0]) * 111_320 * k, (b[1] - a[1]) * 110_540);
}

export class RideDetector {
  ride: Ride | null = null;
  private window: RideSample[] = [];
  private ignored = new Set<string>();

  /** „Nicht in dieser Bahn“: Fahrzeug für die Erkennung ausschließen */
  ignore(id: string): RideEvent[] {
    this.ignored.add(id);
    if (this.ride?.vehicleId === id) {
      this.ride = null;
      return [{ type: 'end', vehicleId: id }];
    }
    return [];
  }

  push(s: RideSample): RideEvent[] {
    const events: RideEvent[] = [];
    this.window.push(s);
    while (this.window.length && s.t - this.window[0]!.t > RIDE_WINDOW_MS) this.window.shift();

    if (this.ride) {
      const r = this.ride;
      if (s.near.some((n) => n.id === r.vehicleId)) r.lastMatch = s.t;
      if (s.t - r.lastMatch > RIDE_LOST_MS) {
        this.ride = null;
        events.push({ type: 'end', vehicleId: r.vehicleId });
      } else if (
        !r.stamped &&
        s.t - r.since >= STAMP_MIN_MS &&
        metersBetween(r.startPos, s.pos) >= STAMP_MIN_M
      ) {
        r.stamped = true;
        events.push({ type: 'stamp', vehicleId: r.vehicleId });
      }
      if (this.ride) return events;
    }

    const w = this.window;
    if (w.length < 3) return events;
    const first = w[0]!;
    if (s.t - first.t < RIDE_MIN_SPAN_MS) return events;
    if (metersBetween(first.pos, s.pos) < RIDE_MIN_MOVE_M) return events;

    // Treffer je Fahrzeug im Fenster
    const hits = new Map<string, { n: number; sum: number }>();
    for (const x of w)
      for (const n of x.near) {
        if (this.ignored.has(n.id)) continue;
        const h = hits.get(n.id) ?? { n: 0, sum: 0 };
        h.n++;
        h.sum += n.d;
        hits.set(n.id, h);
      }
    const ranked = [...hits.entries()]
      .filter(([, h]) => h.n >= Math.max(3, Math.ceil(w.length * 0.8)))
      .sort((a, b) => b[1].n - a[1].n || a[1].sum / a[1].n - b[1].sum / b[1].n);
    if (!ranked.length) return events;
    const [bestId, best] = ranked[0]!;
    const second = ranked[1];
    // zwei Fahrzeuge gleich gut (z. B. hintereinander auf derselben Strecke): abwarten
    if (second && second[1].n === best.n && second[1].sum / second[1].n < (best.sum / best.n) * 1.5)
      return events;
    this.ride = {
      vehicleId: bestId,
      since: first.t,
      startPos: first.pos,
      lastMatch: s.t,
      stamped: false,
    };
    events.push({ type: 'start', vehicleId: bestId });
    return events;
  }
}
