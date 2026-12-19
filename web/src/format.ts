import type { Mode } from '@dl/shared';
/** Formatierung für Zeiten und Verspätungen (immer in Dresdner Ortszeit). */

const timeFmt = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Berlin',
});

const MODE_NAMES: Record<Mode, string> = { tram: 'Straßenbahn', bus: 'Bus', sbahn: 'S-Bahn' };

export function modeName(mode: Mode | undefined): string {
  return mode ? MODE_NAMES[mode] : 'Linie';
}

export function clock(ms: number): string {
  return timeFmt.format(new Date(ms));
}

/** "jetzt", "40 s", "4 min", "1 h 05" – unter 90 s sekundengenau */
export function countdown(ms: number, now: number): string {
  const sec = Math.round((ms - now) / 1000);
  if (sec <= 5) return 'jetzt';
  if (sec < 90) return `${Math.ceil(sec / 10) * 10} s`;
  const min = Math.round((ms - now) / 60_000);
  if (min <= 0) return 'jetzt';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')}`;
}

export type DelayTone = 'ok' | 'early' | 'slight' | 'late' | 'unknown';

export function delayTone(delay: number | null): DelayTone {
  if (delay === null) return 'unknown';
  if (delay < -60) return 'early';
  if (delay < 120) return 'ok';
  if (delay < 300) return 'slight';
  return 'late';
}

/** Kurzform: "pünktlich", "+3", "−1" (Minuten) */
export function delayShort(delay: number | null): string {
  if (delay === null) return '–';
  const min = Math.round(delay / 60);
  if (min === 0) return 'pünktlich';
  return min > 0 ? `+${min}` : `−${Math.abs(min)}`;
}

/** Langform für Screenreader und Detailansichten */
export function delayLong(delay: number | null): string {
  if (delay === null) return 'keine Echtzeitdaten';
  const min = Math.round(delay / 60);
  if (min === 0) return 'pünktlich';
  const n = Math.abs(min);
  return min > 0
    ? `${n} ${n === 1 ? 'Minute' : 'Minuten'} Verspätung`
    : `${n} ${n === 1 ? 'Minute' : 'Minuten'} zu früh`;
}

export function ago(ms: number | null, now: number): string {
  if (!ms) return 'nie';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `vor ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `vor ${m} min`;
  return `vor ${Math.round(m / 60)} h`;
}

/** Für Suche: Kleinschreibung, Umlaute vereinheitlichen, Satzzeichen weg */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/str\.?(\s|$)/g, 'strasse$1')
    .replace(/pl\.?(\s|$)/g, 'platz$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Spieldauer als m:ss bzw. h:mm:ss */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
