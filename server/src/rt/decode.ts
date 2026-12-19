/**
 * Dekodierung des GTFS-RT-Feeds – ohne Abhängigkeiten, damit sie auch im
 * Browser (Web Worker der Handy-Version) und im Echtzeit-Proxy läuft.
 *
 * Der bundesweite Feed ist mehrere MB groß. Statt ihn vollständig in Objekte
 * zu verwandeln, liest ein kleiner Protobuf-Leser je Eintrag nur die trip_id
 * und überspringt alles, was nicht zu unserem Fahrplan gehört.
 */
import type { StopUpdate } from '../core/trip.js';

export interface TripRealtime {
  canceled: boolean;
  updates: StopUpdate[];
  /** Zeitstempel der Meldung (Unix-ms), falls der Feed ihn angibt */
  timestamp?: number | null;
  /** Indizes in RealtimeSnapshot.alerts */
  alerts?: number[];
}

export interface TripAlert {
  header: string;
  description: string;
  /** Störung im engeren Sinn (Umleitung, Ausfall, Bauarbeiten …) */
  disruption: boolean;
}

export interface RealtimeSnapshot {
  /** Zeitstempel aus dem Feed-Header (Unix-ms) */
  feedTime: number;
  /** Schlüssel: `${tripId}|${startDate}`; ohne start_date `${tripId}|` */
  trips: Map<string, TripRealtime>;
  alerts: TripAlert[];
}

// ---------------- Protobuf-Leser ----------------

const td = new TextDecoder();

class Reader {
  pos: number;
  constructor(
    readonly buf: Uint8Array,
    start = 0,
    readonly end = buf.length,
  ) {
    this.pos = start;
  }
  more(): boolean {
    return this.pos < this.end;
  }
  /** Varint als [lo, hi] (je 32 Bit, ohne Vorzeichen) */
  private varint(): [number, number] {
    let lo = 0;
    let hi = 0;
    let shift = 0;
    let b: number;
    do {
      if (this.pos >= this.end) throw new Error('Feed abgeschnitten');
      b = this.buf[this.pos++]!;
      if (shift < 28) lo |= (b & 0x7f) << shift;
      else if (shift === 28) {
        lo |= (b & 0x0f) << 28;
        hi |= (b & 0x7f) >> 4;
      } else hi |= (b & 0x7f) << (shift - 32);
      shift += 7;
    } while (b & 0x80);
    return [lo >>> 0, hi >>> 0];
  }
  uint(): number {
    const [lo, hi] = this.varint();
    return hi * 4294967296 + lo;
  }
  int32(): number {
    return this.varint()[0] | 0;
  }
  int64(): number {
    const [lo, hi] = this.varint();
    return (hi | 0) * 4294967296 + lo;
  }
  tag(): [field: number, wire: number] {
    const t = this.uint();
    return [Math.floor(t / 8), t & 7];
  }
  bytes(): [start: number, end: number] {
    const len = this.uint();
    const s = this.pos;
    this.pos += len;
    if (this.pos > this.end) throw new Error('Feed abgeschnitten');
    return [s, this.pos];
  }
  string(): string {
    const [s, e] = this.bytes();
    return td.decode(this.buf.subarray(s, e));
  }
  sub(): Reader {
    const [s, e] = this.bytes();
    return new Reader(this.buf, s, e);
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.bytes();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`Unbekannter Protobuf-Typ ${wire}`);
  }
}

interface TripDesc {
  tripId: string;
  startDate: string;
  rel: number;
}

function readTripDesc(r: Reader): TripDesc {
  const d: TripDesc = { tripId: '', startDate: '', rel: 0 };
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) d.tripId = r.string();
    else if (f === 3 && w === 2) d.startDate = r.string();
    else if (f === 4 && w === 0) d.rel = r.uint();
    else r.skip(w);
  }
  return d;
}

/** trip_id eines TripUpdate, ohne den Rest zu lesen */
function peekTripId(r: Reader): string | null {
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const t = r.sub();
      while (t.more()) {
        const [g, x] = t.tag();
        if (g === 1 && x === 2) return t.string();
        t.skip(x);
      }
      return null;
    }
    r.skip(w);
  }
  return null;
}

function readEvent(r: Reader): { delay: number | null; time: number | null } {
  let delay: number | null = null;
  let time: number | null = null;
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 0) delay = r.int32();
    else if (f === 2 && w === 0) time = r.int64();
    else r.skip(w);
  }
  return { delay, time };
}

const SR_SKIPPED = 1;
const SR_NO_DATA = 2;
const TRIP_CANCELED = 3;

function readStopUpdate(r: Reader): StopUpdate | null {
  let seq: number | null = null;
  let arr: ReturnType<typeof readEvent> | null = null;
  let dep: ReturnType<typeof readEvent> | null = null;
  let rel = 0;
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 0) seq = r.uint();
    else if (f === 2 && w === 2) arr = readEvent(r.sub());
    else if (f === 3 && w === 2) dep = readEvent(r.sub());
    else if (f === 5 && w === 0) rel = r.uint();
    else r.skip(w);
  }
  if (seq === null) return null;
  return {
    seq,
    arrDelay: arr?.delay ?? null,
    depDelay: dep?.delay ?? null,
    arrTime: arr?.time || null,
    depTime: dep?.time || null,
    skipped: rel === SR_SKIPPED,
    noData: rel === SR_NO_DATA,
  };
}

function readTripUpdate(r: Reader): { desc: TripDesc; rt: TripRealtime } {
  let desc: TripDesc = { tripId: '', startDate: '', rel: 0 };
  const updates: StopUpdate[] = [];
  let timestamp: number | null = null;
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) desc = readTripDesc(r.sub());
    else if (f === 2 && w === 2) {
      const u = readStopUpdate(r.sub());
      if (u) updates.push(u);
    } else if (f === 4 && w === 0) timestamp = r.uint() * 1000 || null;
    else r.skip(w);
  }
  return { desc, rt: { canceled: desc.rel === TRIP_CANCELED, updates, timestamp } };
}

function readTranslated(r: Reader): string {
  let first = '';
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const t = r.sub();
      let text = '';
      let lang = '';
      while (t.more()) {
        const [g, x] = t.tag();
        if (g === 1 && x === 2) text = t.string();
        else if (g === 2 && x === 2) lang = t.string();
        else t.skip(x);
      }
      if (!first || lang.startsWith('de')) first = text;
    } else r.skip(w);
  }
  return first.trim();
}

interface RawAlert {
  header: string;
  description: string;
  trips: TripDesc[];
  start: number | null;
  end: number | null;
}

function readAlert(r: Reader): RawAlert {
  const a: RawAlert = { header: '', description: '', trips: [], start: null, end: null };
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const p = r.sub();
      while (p.more()) {
        const [g, x] = p.tag();
        if (g === 1 && x === 0) a.start = p.uint() * 1000;
        else if (g === 2 && x === 0) a.end = p.uint() * 1000;
        else p.skip(x);
      }
    } else if (f === 5 && w === 2) {
      const s = r.sub();
      while (s.more()) {
        const [g, x] = s.tag();
        if (g === 4 && x === 2) a.trips.push(readTripDesc(s.sub()));
        else s.skip(x);
      }
    } else if (f === 10 && w === 2) a.header = readTranslated(r.sub());
    else if (f === 11 && w === 2) a.description = readTranslated(r.sub());
    else r.skip(w);
  }
  return a;
}

/** Hinweise, die nur die Datenherkunft nennen – kein Inhalt für Fahrgäste */
const BOILERPLATE = /Echtzeitdaten aufbereitet|bereitgestellt von/i;
const DISRUPTION =
  /umleitung|störung|ausfall|fällt|entfällt|ersatzverkehr|schienenersatz|baustelle|bauarbeiten|sperrung|gesperrt|verspätung|unfall|polizeieinsatz|feuerwehr|umgeleitet|verlegt|nicht bedient|kein halt/i;

export function classifyAlert(header: string, description: string): TripAlert | null {
  const h = header.trim();
  let d = description.trim();
  if (!h && (!d || BOILERPLATE.test(d))) return null;
  if (d === h || BOILERPLATE.test(d)) d = '';
  const text = h || d;
  if (!text) return null;
  return {
    header: text,
    description: h ? d : '',
    disruption: DISRUPTION.test(`${h} ${d}`),
  };
}

/**
 * Dekodiert einen Feed und behält nur Fahrten (und an sie gebundene Hinweise),
 * für die `keep` true liefert.
 */
export function decodeFeed(
  buf: Uint8Array,
  keep: (tripId: string) => boolean,
  now = Date.now(),
): RealtimeSnapshot {
  const trips = new Map<string, TripRealtime>();
  const rawAlerts: RawAlert[] = [];
  let feedTime: number | null = null;
  const r = new Reader(buf);
  while (r.more()) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) {
      const h = r.sub();
      while (h.more()) {
        const [g, x] = h.tag();
        if (g === 3 && x === 0) feedTime = h.uint() * 1000;
        else h.skip(x);
      }
    } else if (f === 2 && w === 2) {
      const e = r.sub();
      while (e.more()) {
        const [g, x] = e.tag();
        if (g === 3 && x === 2) {
          const [s, end] = e.bytes();
          const tripId = peekTripId(new Reader(buf, s, end));
          if (!tripId || !keep(tripId)) continue;
          const { desc, rt } = readTripUpdate(new Reader(buf, s, end));
          // Ohne start_date gilt das Update für den Betriebstag, an dem die Fahrt gerade läuft
          trips.set(`${desc.tripId}|${desc.startDate}`, rt);
        } else if (g === 5 && x === 2) {
          const a = readAlert(e.sub());
          if (a.trips.some((t) => keep(t.tripId))) rawAlerts.push(a);
        } else e.skip(x);
      }
    } else r.skip(w);
  }

  // Hinweise zusammenfassen und an die Fahrten hängen
  const alerts: TripAlert[] = [];
  const index = new Map<string, number>();
  for (const a of rawAlerts) {
    if ((a.start && a.start > now) || (a.end && a.end < now)) continue;
    const c = classifyAlert(a.header, a.description);
    if (!c) continue;
    const k = `${c.header}\n${c.description}`;
    let i = index.get(k);
    if (i === undefined) {
      i = alerts.push(c) - 1;
      index.set(k, i);
    }
    for (const t of a.trips) {
      if (!keep(t.tripId)) continue;
      const key = `${t.tripId}|${t.startDate}`;
      let rt = trips.get(key);
      if (!rt) trips.set(key, (rt = { canceled: false, updates: [], timestamp: null }));
      if (!rt.alerts) rt.alerts = [];
      if (!rt.alerts.includes(i)) rt.alerts.push(i);
    }
  }
  return { feedTime: feedTime ?? now, trips, alerts };
}

/**
 * Kopiert nur die Einträge, deren Fahrt `keep` erfüllt, in einen neuen,
 * gültigen Feed (Bytes unverändert). Für den Echtzeit-Proxy.
 */
export function filterFeed(buf: Uint8Array, keep: (tripId: string) => boolean): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  const r = new Reader(buf);
  while (r.more()) {
    const start = r.pos;
    const [f, w] = r.tag();
    if (f === 2 && w === 2) {
      const [s, end] = r.bytes();
      if (!entityMatches(buf, s, end, keep)) continue;
    } else r.skip(w);
    parts.push(buf.subarray(start, r.pos));
    size += r.pos - start;
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function entityMatches(
  buf: Uint8Array,
  s: number,
  end: number,
  keep: (tripId: string) => boolean,
): boolean {
  const e = new Reader(buf, s, end);
  while (e.more()) {
    const [g, x] = e.tag();
    if (g === 3 && x === 2) {
      const id = peekTripId(e.sub());
      return !!id && keep(id);
    }
    if (g === 5 && x === 2) return readAlert(e.sub()).trips.some((t) => keep(t.tripId));
    e.skip(x);
  }
  return false;
}
