/**
 * TLMS-Nachrichten lesen – ohne Node-Abhängigkeiten (auch im Web Worker).
 */
import type { TlmsPoint } from '../core/live.js';

export const DRESDEN_REGION = 0;
/** Wegpunkte älter als das werden verworfen */
export const TLMS_MAX_AGE_MS = 90_000;

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Wandelt eine TLMS-Nachricht in einen Wegpunkt; null, wenn unbrauchbar. */
export function parseTlmsMessage(raw: string, now = Date.now()): TlmsPoint | null {
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    m = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const region = num(m.region);
  if (region !== null && region !== DRESDEN_REGION) return null;
  const lat = num(m.lat);
  const lon = num(m.lon);
  const line = num(m.line);
  if (lat === null || lon === null || line === null) return null;
  // Grobe Plausibilität: Dresdner Umland
  if (lat < 50.9 || lat > 51.2 || lon < 13.5 || lon > 14.0) return null;
  let time = num(m.time);
  if (time === null) time = now;
  else if (time < 1e11)
    time *= 1000; // Sekunden → ms
  else if (time > 1e14) time = Math.round(time / 1000); // µs → ms
  // Zeitstempel weit in der Zukunft oder Vergangenheit: auf Empfangszeit setzen
  if (Math.abs(time - now) > 10 * 60_000) time = now;
  return { line: String(line), run: num(m.run), lat, lon, time };
}
