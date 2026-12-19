/**
 * Zeitzonen-Helfer ohne externe Bibliothek.
 *
 * GTFS-Zeiten sind relativ zu "12:00 Uhr Ortszeit minus 12 Stunden" des
 * Betriebstags. Das ist an normalen Tagen Mitternacht, an Tagen mit
 * Zeitumstellung aber nicht. Deshalb rechnen wir explizit damit.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function localParts(ms: number, tz: string): LocalParts {
  const parts = dtf(tz).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** Offset der Zeitzone zum Zeitpunkt `ms` in Millisekunden (Ortszeit − UTC). */
export function tzOffsetMs(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Unix-ms für eine lokale Wanduhrzeit in `tz`. */
export function zonedToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  tz: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  let t = guess - tzOffsetMs(guess, tz);
  // zweite Iteration fängt Zeitumstellungen ab
  t = guess - tzOffsetMs(t, tz);
  return t;
}

/** Betriebstag als YYYYMMDD-Zahl */
export type ServiceDate = number;

export function serviceDateOf(year: number, month: number, day: number): ServiceDate {
  return year * 10000 + month * 100 + day;
}

export function parseServiceDate(d: ServiceDate): { year: number; month: number; day: number } {
  return { year: Math.floor(d / 10000), month: Math.floor(d / 100) % 100, day: d % 100 };
}

export function addDays(d: ServiceDate, n: number): ServiceDate {
  const { year, month, day } = parseServiceDate(d);
  const t = new Date(Date.UTC(year, month - 1, day + n));
  return serviceDateOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Wochentag 0 = Montag … 6 = Sonntag */
export function weekdayOf(d: ServiceDate): number {
  const { year, month, day } = parseServiceDate(d);
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/** Nullpunkt der GTFS-Zeiten eines Betriebstags (12:00 Ortszeit − 12 h) in Unix-ms. */
export function serviceDayOrigin(d: ServiceDate, tz: string): number {
  const { year, month, day } = parseServiceDate(d);
  return zonedToEpoch(year, month, day, 12, 0, 0, tz) - 12 * 3600_000;
}

/** Lokaler Kalendertag eines Zeitpunkts */
export function localDateOf(ms: number, tz: string): ServiceDate {
  const p = localParts(ms, tz);
  return serviceDateOf(p.year, p.month, p.day);
}

/** "HH:MM:SS" (auch > 24 h) in Sekunden; null bei leer/ungültig. */
export function parseGtfsTime(s: string): number | null {
  if (!s) return null;
  const m = /^\s*(\d{1,3}):(\d{2}):(\d{2})\s*$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
