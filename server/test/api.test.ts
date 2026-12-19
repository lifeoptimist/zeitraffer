import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { LiveSnapshot, Meta } from '@dl/shared';
import { buildApp } from '../src/app.js';
import { LiveService } from '../src/service.js';
import { hms, makeModel } from './helpers.js';

describe('API', () => {
  let app: FastifyInstance;
  const service = new LiveService();

  beforeAll(async () => {
    // Fahrten über den ganzen Tag, damit der Test zu jeder Uhrzeit Fahrzeuge findet
    const specs = [];
    for (let h = 0; h < 30; h++) {
      for (let m = 0; m < 60; m += 3) {
        const t = hms(h, m);
        specs.push({ id: `T${h}_${m}`, times: [t, t + 240, t + 480, t + 720] });
      }
    }
    service.setModel(makeModel(specs));
    app = await buildApp(service);
  });

  afterAll(async () => {
    await app.close();
    service.stop();
  });

  it('liefert Metadaten mit Linien und Haltestellen', async () => {
    const res = await app.inject('/api/meta');
    expect(res.statusCode).toBe(200);
    const meta = res.json<Meta>();
    expect(meta.lines[0]!.name).toBe('3');
    expect(meta.stops).toHaveLength(4);
    expect(meta.attribution.length).toBeGreaterThan(0);
  });

  it('liefert einen Snapshot und kennzeichnet fehlende Echtzeit ehrlich', async () => {
    const snap = (await app.inject('/api/snapshot')).json<LiveSnapshot>();
    expect(snap.vehicles.length).toBeGreaterThan(0);
    expect(snap.status.schedule.ok).toBe(true);
    expect(snap.status.realtime.ok).toBe(false);
    expect(snap.vehicles.every((v) => v.source === 'schedule')).toBe(true);
  });

  it('liefert Fahrzeugdetails, Abfahrten und 404 für Unbekanntes', async () => {
    const snap = (await app.inject('/api/snapshot')).json<LiveSnapshot>();
    const v = snap.vehicles[0]!;
    const det = await app.inject(`/api/vehicles/${encodeURIComponent(v.id)}`);
    expect(det.statusCode).toBe(200);
    expect(det.json().stops).toHaveLength(4);
    expect((await app.inject('/api/vehicles/nix@20260101')).statusCode).toBe(404);
    const dep = await app.inject('/api/stops/S0/departures');
    expect(dep.statusCode).toBe(200);
    expect(dep.json().departures.length).toBeGreaterThan(0);
    expect((await app.inject('/api/stops/nix/departures')).statusCode).toBe(404);
    const one = await app.inject('/api/stops/S0/departures?limit=1');
    expect(one.json().departures.length).toBe(1);
  });

  it('liefert das Liniennetz mit ETag', async () => {
    const res = await app.inject('/api/network');
    expect(res.statusCode).toBe(200);
    expect(res.json().features.length).toBe(1);
    const again = await app.inject({
      url: '/api/network',
      headers: { 'if-none-match': res.headers.etag as string },
    });
    expect(again.statusCode).toBe(304);
  });

  it('meldet ohne Fahrplan 503 und keine Fahrzeuge', async () => {
    const empty = new LiveService();
    const a = await buildApp(empty);
    expect((await a.inject('/api/meta')).statusCode).toBe(503);
    const snap = (await a.inject('/api/snapshot')).json<LiveSnapshot>();
    expect(snap.vehicles).toHaveLength(0);
    expect(snap.status.schedule.ok).toBe(false);
    expect(snap.status.schedule.message).toMatch(/Fahrplan/);
    await a.close();
  });
});
