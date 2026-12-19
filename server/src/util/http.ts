/**
 * HTTP-Helfer: bedingte Abrufe (ETag/Last-Modified), Timeouts und Backoff.
 * Quellen werden sparsam abgefragt; Fehler führen zu wachsenden Pausen.
 */
import { createWriteStream } from 'node:fs';
import { rename, unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { log } from './log.js';

const UA = 'DresdenLive/0.1 (privates, nicht-kommerzielles Projekt)';

export interface Validators {
  etag?: string | null;
  lastModified?: string | null;
}

export interface ConditionalResult<T> {
  notModified: boolean;
  data?: T;
  validators: Validators;
}

function conditionalHeaders(v: Validators | undefined): Record<string, string> {
  const h: Record<string, string> = { 'user-agent': UA };
  if (v?.etag) h['if-none-match'] = v.etag;
  if (v?.lastModified) h['if-modified-since'] = v.lastModified;
  return h;
}

function validatorsOf(res: Response, prev?: Validators): Validators {
  return {
    etag: res.headers.get('etag') ?? prev?.etag ?? null,
    lastModified: res.headers.get('last-modified') ?? prev?.lastModified ?? null,
  };
}

/** Lädt einen Binär-Body bedingt herunter (gzip wird von fetch automatisch entpackt). */
export async function fetchBuffer(
  url: string,
  prev?: Validators,
  timeoutMs = 60_000,
): Promise<ConditionalResult<Buffer>> {
  const res = await fetch(url, {
    headers: { ...conditionalHeaders(prev), 'accept-encoding': 'gzip' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 304) return { notModified: true, validators: prev ?? {} };
  if (!res.ok) throw new Error(`HTTP ${res.status} für ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  return { notModified: false, data, validators: validatorsOf(res, prev) };
}

export async function fetchJson<T>(url: string, timeoutMs = 120_000): Promise<T> {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} für ${url}`);
  return (await res.json()) as T;
}

/** Lädt eine große Datei bedingt auf die Platte (atomar über .part-Datei). */
export async function downloadFile(
  url: string,
  dest: string,
  prev?: Validators,
  timeoutMs = 30 * 60_000,
): Promise<ConditionalResult<string>> {
  const res = await fetch(url, {
    headers: conditionalHeaders(prev),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 304) return { notModified: true, validators: prev ?? {} };
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} für ${url}`);
  const part = `${dest}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as WebReadableStream), createWriteStream(part));
    await rename(part, dest);
  } catch (err) {
    await unlink(part).catch(() => undefined);
    throw err;
  }
  return { notModified: false, data: dest, validators: validatorsOf(res, prev) };
}

/** Exponentielles Backoff mit Obergrenze und etwas Zufall. */
export class Backoff {
  private failures = 0;
  constructor(
    private readonly baseMs: number,
    private readonly maxMs: number,
  ) {}

  success(): void {
    this.failures = 0;
  }

  failure(): void {
    this.failures++;
  }

  get failureCount(): number {
    return this.failures;
  }

  /** Wartezeit bis zum nächsten Versuch */
  nextDelay(): number {
    if (this.failures === 0) return this.baseMs;
    const d = Math.min(this.maxMs, this.baseMs * 2 ** Math.min(this.failures, 10));
    return Math.round(d * (0.85 + Math.random() * 0.3));
  }
}

export function errMsg(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
    return cause?.code ? `${err.message} (${cause.code})` : err.message;
  }
  return String(err);
}

export { log };
