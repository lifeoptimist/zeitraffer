/** Fastify-App mit REST-Routen und Server-Sent Events. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import type { LiveSnapshot } from '@dl/shared';
import { config } from './config.js';
import type { LiveService } from './service.js';

interface Client {
  send: (s: string) => void;
  tlms: boolean;
}

export async function buildApp(
  service: LiveService,
  opts: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ? { level: 'info' } : false });
  await app.register(compress, { global: true, threshold: 1024 });

  // ---------- SSE ----------
  const clients = new Set<Client>();
  let ticker: NodeJS.Timeout | null = null;

  const broadcast = () => {
    if (!clients.size) return;
    const now = Date.now();
    let plain: string | null = null;
    let withTlms: string | null = null;
    for (const c of clients) {
      if (c.tlms) {
        withTlms ??= frame('snapshot', service.snapshot(now, true));
        c.send(withTlms);
      } else {
        plain ??= frame('snapshot', service.snapshot(now, false));
        c.send(plain);
      }
    }
  };

  const ensureTicker = () => {
    if (!ticker && clients.size) ticker = setInterval(broadcast, config.snapshotIntervalMs);
    if (ticker && !clients.size) {
      clearInterval(ticker);
      ticker = null;
    }
  };

  app.get('/api/live', (req, reply) => {
    const q = req.query as { tlms?: string };
    const wantsTlms = q.tlms === '1';
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const client: Client = { send: (s) => res.write(s), tlms: wantsTlms };
    const unsubscribe = wantsTlms ? service.subscribeTlms() : () => undefined;
    clients.add(client);
    ensureTicker();
    client.send(frame('snapshot', service.snapshot(Date.now(), wantsTlms)));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.raw.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
      unsubscribe();
      ensureTicker();
    });
  });

  app.addHook('onClose', async () => {
    if (ticker) clearInterval(ticker);
  });

  // ---------- REST ----------
  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/status', async () => service.status());

  app.get('/api/snapshot', async (req) => {
    const q = req.query as { tlms?: string };
    return service.snapshot(Date.now(), q.tlms === '1');
  });

  app.get('/api/meta', async (_req, reply) => {
    const meta = service.meta();
    if (!meta)
      return reply
        .code(503)
        .send({ error: 'Fahrplan wird noch geladen', status: service.status() });
    reply.header('cache-control', 'public, max-age=300');
    return meta;
  });

  app.get('/api/network', async (req, reply) => {
    const net = service.network();
    if (!net) return reply.code(503).send({ error: 'Fahrplan wird noch geladen' });
    reply.header('etag', net.etag).header('cache-control', 'public, max-age=3600');
    if (req.headers['if-none-match'] === net.etag) return reply.code(304).send();
    reply.type('application/geo+json');
    return reply.send(net.body);
  });

  app.get('/api/vehicles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const v = service.vehicle(id);
    if (!v) return reply.code(404).send({ error: 'Fahrzeug nicht gefunden' });
    return v;
  });

  app.get('/api/lines/:id/schema', async (req, reply) => {
    const { id } = req.params as { id: string };
    const s = service.lineSchema(id);
    if (!s) return reply.code(404).send({ error: 'Linie nicht gefunden' });
    reply.header('cache-control', 'no-store');
    return s;
  });

  app.get('/api/reach', async (req, reply) => {
    const q = req.query as { lon?: string; lat?: string; min?: string };
    const lon = Number(q.lon);
    const lat = Number(q.lat);
    const min = Math.min(60, Math.max(5, Number(q.min) || 30));
    if (!Number.isFinite(lon) || !Number.isFinite(lat))
      return reply.code(400).send({ error: 'lon und lat angeben' });
    const r = service.reach([lon, lat], min);
    if (!r) return reply.code(503).send({ error: 'Fahrplan wird geladen' });
    reply.header('cache-control', 'no-store');
    return r;
  });

  app.get('/api/stops/:id/departures', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { limit } = req.query as { limit?: string };
    const n = Math.min(100, Math.max(1, Number(limit) || 30));
    const d = service.departures(id, Date.now(), n);
    if (!d) return reply.code(404).send({ error: 'Haltestelle nicht gefunden' });
    reply.header('cache-control', 'no-store');
    return d;
  });

  // ---------- Frontend (Produktion) ----------
  if (config.webDir && existsSync(config.webDir)) {
    await app.register(fastifyStatic, { root: config.webDir, wildcard: false, maxAge: '1h' });
    const indexFile = path.join(config.webDir, 'index.html');
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || !existsSync(indexFile)) {
        return reply.code(404).send({ error: 'Nicht gefunden' });
      }
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
  }

  return app;
}

function frame(event: string, data: LiveSnapshot): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
