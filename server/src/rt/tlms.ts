/**
 * Optionale Zusatzquelle: TLMS (tlm.solutions) – aus Funktelegrammen (R09)
 * abgeleitete Wegpunkte der Dresdner Straßenbahnen. Community-Projekt ohne
 * Verfügbarkeitszusage: Die App muss ohne TLMS voll funktionieren.
 *
 * Format laut Quelltext (funnel / tlms.rs, telegram.proto "GrpcWaypoint"):
 * id, source, time, region, lat, lon, line, run, delayed?,
 * r09_reporting_point?, r09_destination_number?. 64-Bit-Werte können als
 * String kommen; der Parser ist daher tolerant. Live bestätigt werden konnte
 * das Format bei der Prüfung nicht (Dienst lieferte HTTP 502).
 */
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { TlmsPoint } from '../core/live.js';
import { config } from '../config.js';
import { Backoff, errMsg } from '../util/http.js';
import { log } from '../util/log.js';

const DRESDEN_REGION = 0;
/** Wegpunkte älter als das werden verworfen */
const MAX_AGE_MS = 90_000;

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

export interface TlmsStatus {
  enabled: boolean;
  connected: boolean;
  lastMessage: number | null;
  error: string | null;
  vehicles: number;
}

export class TlmsClient {
  private ws: WebSocket | null = null;
  private points = new Map<string, TlmsPoint>();
  private backoff = new Backoff(5_000, 5 * 60_000);
  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private connected = false;
  private lastMessage: number | null = null;
  private lastError: string | null = null;

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) this.connect();
    else this.disconnect();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private connect(): void {
    if (!this.enabled || this.ws) return;
    const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
    const ws = new WebSocket(config.tlmsUrl, {
      agent: proxy ? new HttpsProxyAgent(proxy) : undefined,
      handshakeTimeout: 15_000,
    });
    this.ws = ws;
    ws.on('open', () => {
      this.connected = true;
      this.lastError = null;
      this.backoff.success();
      ws.send(JSON.stringify({ lines: [], regions: [DRESDEN_REGION] }));
      log.info('TLMS verbunden');
    });
    ws.on('message', (data: WebSocket.RawData) => {
      const p = parseTlmsMessage(data.toString());
      if (!p) return;
      this.lastMessage = Date.now();
      this.points.set(`${p.line}/${p.run ?? '?'}`, p);
    });
    ws.on('unexpected-response', (_req, res) => {
      this.lastError = `HTTP ${res.statusCode}`;
    });
    ws.on('error', (err) => {
      this.lastError = this.lastError ?? errMsg(err);
    });
    ws.on('close', () => {
      this.connected = false;
      this.ws = null;
      if (!this.enabled) return;
      this.backoff.failure();
      const delay = this.backoff.nextDelay();
      log.warn(
        `TLMS getrennt (${this.lastError ?? 'geschlossen'}), neuer Versuch in ${Math.round(delay / 1000)} s`,
      );
      this.timer = setTimeout(() => this.connect(), delay);
    });
  }

  private disconnect(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.points.clear();
  }

  /** Aktuelle, frische Wegpunkte */
  current(now = Date.now()): TlmsPoint[] {
    if (!this.enabled) return [];
    const out: TlmsPoint[] = [];
    for (const [k, p] of this.points) {
      if (now - p.time > MAX_AGE_MS) this.points.delete(k);
      else out.push(p);
    }
    return out;
  }

  status(now = Date.now()): TlmsStatus {
    return {
      enabled: this.enabled,
      connected: this.connected,
      lastMessage: this.lastMessage,
      error: this.enabled && !this.connected ? (this.lastError ?? 'Verbinde …') : null,
      vehicles: this.current(now).length,
    };
  }
}
