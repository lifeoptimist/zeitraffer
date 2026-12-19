/**
 * Reine Funktionen für Fahrzeiten und Positionen einer Fahrt.
 *
 * Alle Zeiten in Sekunden relativ zum Nullpunkt des Betriebstags (GTFS-Zeit),
 * alle Distanzen in Metern entlang der Fahrtgeometrie.
 */

export interface StopTimesInput {
  arr: ArrayLike<number>;
  dep: ArrayLike<number>;
  dist: ArrayLike<number>;
}

export interface EffectiveTimes {
  arr: Float64Array;
  dep: Float64Array;
}

/** Standard-Haltezeit in Sekunden, wenn der Fahrplan keine angibt */
export const DEFAULT_DWELL = { tram: 20, bus: 15, sbahn: 40 } as const;

/**
 * Glättet minutengenaue Fahrplanzeiten: Folgen von Halten mit derselben Minute
 * (0 s Fahrzeit) werden anteilig nach Distanz bis zur nächsten späteren Zeit
 * verteilt. Ohne spätere Zeit (Fahrtende) werden 30 s je Abschnitt angesetzt.
 */
export function smoothTimes({ arr, dep, dist }: StopTimesInput): EffectiveTimes {
  const n = arr.length;
  const a = Float64Array.from(arr);
  const d = Float64Array.from(dep);
  for (let k = 0; k < n; k++) if (d[k]! < a[k]!) d[k] = a[k]!;

  let i = 0;
  while (i < n - 1) {
    // Lauf i..j finden, in dem jeder Abschnitt keine Fahrzeit hat
    let j = i;
    while (j < n - 1 && a[j + 1]! <= d[j]!) j++;
    if (j === i) {
      i++;
      continue;
    }
    const T = d[i]!;
    const next = j + 1 < n ? j + 1 : -1;
    if (next >= 0) {
      const T2 = a[next]!;
      const span = dist[next]! - dist[i]!;
      for (let k = i + 1; k <= j; k++) {
        const frac = span > 0 ? (dist[k]! - dist[i]!) / span : (k - i) / (next - i);
        const t = T + (T2 - T) * frac;
        a[k] = t;
        d[k] = Math.max(t, Math.min(d[k]!, T2));
      }
    } else {
      for (let k = i + 1; k <= j; k++) {
        a[k] = T + 30 * (k - i);
        d[k] = a[k]!;
      }
    }
    i = j + 1;
  }
  return { arr: a, dep: d };
}

/**
 * Setzt Mindesthaltezeiten: Die (angezeigte) Abfahrtszeit bleibt, die Ankunft
 * wird vorgezogen – höchstens um 40 % der vorherigen Fahrzeit.
 */
export function applyDwell(t: EffectiveTimes, minDwell: number): EffectiveTimes {
  const a = Float64Array.from(t.arr);
  const d = Float64Array.from(t.dep);
  for (let k = 1; k < a.length - 1; k++) {
    const missing = minDwell - (d[k]! - a[k]!);
    if (missing <= 0) continue;
    const travel = a[k]! - d[k - 1]!;
    const shift = Math.max(0, Math.min(missing, travel * 0.4));
    a[k] = a[k]! - shift;
  }
  return { arr: a, dep: d };
}

// ---------------- Echtzeit ----------------

export interface StopUpdate {
  seq: number;
  arrDelay?: number | null;
  depDelay?: number | null;
  /** absolute Zeiten in Unix-Sekunden, falls kein Delay angegeben */
  arrTime?: number | null;
  depTime?: number | null;
  skipped?: boolean;
  noData?: boolean;
}

export interface Delays {
  arr: Float64Array;
  dep: Float64Array;
  skipped: Uint8Array;
  /** true, wenn für diesen Halt Echtzeit vorliegt (direkt oder fortgeschrieben) */
  known: Uint8Array;
}

/**
 * Überträgt Stop-Time-Updates nach GTFS-RT-Regeln auf alle Halte:
 * Eine Verspätung gilt ab ihrem Halt für alle folgenden Halte, bis ein neues
 * Update kommt. Halte vor dem ersten Update erhalten dessen Verspätung.
 *
 * @param seqs  stop_sequence je Halt (aufsteigend)
 * @param sched Fahrplanzeiten (s, GTFS-Zeit) für die Umrechnung absoluter Zeiten
 * @param originSec Nullpunkt des Betriebstags in Unix-Sekunden
 */
export function propagateDelays(
  seqs: ArrayLike<number>,
  updates: StopUpdate[],
  sched: { arr: ArrayLike<number>; dep: ArrayLike<number> },
  originSec: number,
): Delays {
  const n = seqs.length;
  const out: Delays = {
    arr: new Float64Array(n),
    dep: new Float64Array(n),
    skipped: new Uint8Array(n),
    known: new Uint8Array(n),
  };
  const ups = updates.filter((u) => !u.noData).sort((x, y) => x.seq - y.seq);
  if (!ups.length) return out;

  const delayOf = (u: StopUpdate, k: number, kind: 'arr' | 'dep'): number | null => {
    const dl = kind === 'arr' ? u.arrDelay : u.depDelay;
    if (dl !== undefined && dl !== null) return dl;
    const tm = kind === 'arr' ? u.arrTime : u.depTime;
    if (tm !== undefined && tm !== null && k >= 0) {
      const s = kind === 'arr' ? sched.arr[k]! : sched.dep[k]!;
      return tm - (originSec + s);
    }
    return null;
  };

  // Index der Halte nach stop_sequence
  const indexOf = new Map<number, number>();
  for (let k = 0; k < n; k++) indexOf.set(seqs[k]!, k);

  let ui = 0;
  let current: number | null = null; // fortgeschriebene Verspätung
  const first = ups[0]!;
  const firstIdx = indexOf.get(first.seq) ?? -1;
  const firstDelay = delayOf(first, firstIdx, 'arr') ?? delayOf(first, firstIdx, 'dep');

  for (let k = 0; k < n; k++) {
    const seq = seqs[k]!;
    while (ui < ups.length && ups[ui]!.seq < seq) {
      // Update für einen Halt, den wir nicht kennen: trotzdem fortschreiben
      const u = ups[ui]!;
      const v = delayOf(u, -1, 'dep') ?? delayOf(u, -1, 'arr');
      if (v !== null) current = v;
      ui++;
    }
    const u = ui < ups.length && ups[ui]!.seq === seq ? ups[ui] : undefined;
    if (u) {
      const ad = delayOf(u, k, 'arr');
      const dd = delayOf(u, k, 'dep');
      const a: number = ad ?? dd ?? current ?? firstDelay ?? 0;
      const d: number = dd ?? ad ?? current ?? firstDelay ?? 0;
      out.arr[k] = a;
      out.dep[k] = d;
      out.known[k] = 1;
      if (u.skipped) out.skipped[k] = 1;
      current = d;
      ui++;
    } else {
      const v = current ?? firstDelay ?? 0;
      out.arr[k] = v;
      out.dep[k] = v;
      out.known[k] = current !== null || firstDelay !== null ? 1 : 0;
    }
  }
  return out;
}

/**
 * Wendet Verspätungen auf die effektiven Zeiten an und erzwingt eine
 * monotone Zeitfolge (kein Halt vor dem vorherigen). Ausgelassene Halte
 * werden ohne Haltezeit durchfahren.
 */
export function predictTimes(eff: EffectiveTimes, delays: Delays | null): EffectiveTimes {
  const n = eff.arr.length;
  const a = new Float64Array(n);
  const d = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    a[k] = eff.arr[k]! + (delays ? delays.arr[k]! : 0);
    d[k] = eff.dep[k]! + (delays ? delays.dep[k]! : 0);
    if (delays?.skipped[k]) d[k] = a[k]!;
    if (k > 0 && a[k]! < d[k - 1]!) a[k] = d[k - 1]!;
    if (d[k]! < a[k]!) d[k] = a[k]!;
  }
  return { arr: a, dep: d };
}

// ---------------- Position ----------------

export type TripState = 'waiting' | 'stopped' | 'moving';

export interface TripPosition {
  /** Distanz entlang der Geometrie (m) */
  s: number;
  state: TripState;
  /** Index des aktuellen bzw. zuletzt verlassenen Halts */
  index: number;
}

/** Wie lange vor Abfahrt ein Fahrzeug an der Starthaltestelle gezeigt wird (s) */
export const PRE_DEPARTURE = 180;
/** Wie lange nach Ankunft an der Endhaltestelle es noch gezeigt wird (s) */
export const POST_ARRIVAL = 30;

/** Sanfte Anfahr-/Bremskurve, die trotzdem nie stehen bleibt. */
export function ease(f: number): number {
  const c = Math.max(0, Math.min(1, f));
  return 0.5 * c + 0.5 * (c * c * (3 - 2 * c));
}

/**
 * Position einer Fahrt zum Zeitpunkt t (GTFS-Sekunden des Betriebstags).
 * null, wenn die Fahrt zu diesem Zeitpunkt nicht unterwegs ist.
 */
export function positionAt(
  t: number,
  times: EffectiveTimes,
  dist: ArrayLike<number>,
): TripPosition | null {
  const n = times.arr.length;
  if (n === 0) return null;
  const first = times.dep[0]!;
  const last = times.arr[n - 1]!;
  if (t < first - PRE_DEPARTURE || t > last + POST_ARRIVAL) return null;
  if (n === 1) return { s: dist[0]!, state: 'stopped', index: 0 };
  if (t <= first) return { s: dist[0]!, state: 'waiting', index: 0 };
  if (t >= last) return { s: dist[n - 1]!, state: 'stopped', index: n - 1 };

  // binäre Suche: letzter Halt mit arr <= t
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times.arr[mid]! <= t) lo = mid;
    else hi = mid;
  }
  const k = lo;
  if (t <= times.dep[k]!) return { s: dist[k]!, state: 'stopped', index: k };
  const t0 = times.dep[k]!;
  const t1 = times.arr[k + 1]!;
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
  const s = dist[k]! + ease(f) * (dist[k + 1]! - dist[k]!);
  return { s, state: 'moving', index: k };
}
