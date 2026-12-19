import { expect, test, type Page } from '@playwright/test';
import {
  encodeTrack,
  type LiveSnapshot,
  type Meta,
  type StopDepartures,
  type VehicleDetail,
} from '@dl/shared';

// Smoke-Test ohne Netz: Die API wird mit kleinen Fixtures gemockt,
// Kartenkacheln werden blockiert. Geprüft wird der Kern-Flow der Oberfläche.

const POSTPLATZ = { lon: 13.7335, lat: 51.0505 };

function fixtures(now: number) {
  const meta: Meta = {
    lines: [
      { id: 'r3', name: '3', mode: 'tram', color: '#A8287F', textColor: '#FFFFFF', sort: 3 },
      { id: 'r62', name: '62', mode: 'bus', color: '#B5245F', textColor: '#FFFFFF', sort: 162 },
    ],
    stops: [
      { id: 's1', name: 'Postplatz', ...POSTPLATZ, lines: ['r3', 'r62'], modes: ['tram', 'bus'] },
      {
        id: 's2',
        name: 'Hauptbahnhof',
        lon: 13.7325,
        lat: 51.0405,
        lines: ['r3'],
        modes: ['tram'],
      },
    ],
    scheduleVersion: 'test',
    attribution: ['Fahrplan: VVO/DELFI (Test)'],
  };
  const track = encodeTrack(
    Array.from({ length: 13 }, (_, i) => [POSTPLATZ.lon, POSTPLATZ.lat - i * 0.00005]),
  );
  const snapshot: LiveSnapshot = {
    serverTime: now,
    trackStart: now,
    trackStep: 1000,
    vehicles: [
      {
        id: 't1@20261219',
        tripId: 't1',
        lineId: 'r3',
        headsign: 'Wilder Mann',
        delay: 60,
        source: 'realtime',
        geometry: 'exact',
        state: 'moving',
        nextStop: 'Hauptbahnhof',
        bearing: 180,
        track,
      },
    ],
    status: {
      schedule: { ok: true, updatedAt: now, version: 'test' },
      realtime: { ok: true, updatedAt: now, tripsWithRealtime: 1 },
      tlms: { ok: false, updatedAt: null, enabled: false },
    },
  };
  const detail: VehicleDetail = {
    id: 't1@20261219',
    tripId: 't1',
    lineId: 'r3',
    headsign: 'Wilder Mann',
    delay: 60,
    source: 'realtime',
    geometry: 'exact',
    stops: [
      { stopId: 's1', name: 'Postplatz', scheduled: now - 60_000, predicted: now, passed: true },
      {
        stopId: 's2',
        name: 'Hauptbahnhof',
        scheduled: now + 120_000,
        predicted: now + 180_000,
        passed: false,
      },
    ],
  };
  const departures: StopDepartures = {
    stop: meta.stops[0]!,
    generatedAt: now,
    departures: [
      {
        tripId: 't2',
        vehicleId: 't2@20261219',
        lineId: 'r62',
        headsign: 'Johannstadt',
        platform: '4',
        scheduled: now + 240_000,
        predicted: now + 240_000,
        delay: 0,
        canceled: false,
        realtime: true,
      },
    ],
  };
  return { meta, snapshot, detail, departures };
}

async function mockApi(page: Page) {
  const f = fixtures(Date.now());
  await page.route(/tiles\.openfreemap\.org/, (r) => r.abort());
  await page.route('**/api/meta', (r) => r.fulfill({ json: f.meta }));
  await page.route('**/api/network', (r) =>
    r.fulfill({ json: { type: 'FeatureCollection', features: [] } }),
  );
  await page.route('**/api/live**', (r) =>
    r.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: `retry: 60000\nevent: snapshot\ndata: ${JSON.stringify(f.snapshot)}\n\n`,
    }),
  );
  await page.route('**/api/vehicles/**', (r) => r.fulfill({ json: f.detail }));
  await page.route('**/api/stops/**', (r) => r.fulfill({ json: f.departures }));
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test('Karte lädt, zeigt Fahrzeug und Quellenhinweis', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#splash')).toBeHidden();
  const vehicle = page.getByRole('button', { name: /Straßenbahn 3 nach Wilder Mann/ });
  await expect(vehicle).toBeAttached();
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText(/OpenStreetMap/);
  expect(errors).toEqual([]);
});

test('Fahrzeug antippen öffnet Details mit nächsten Halten', async ({ page }) => {
  await page.goto('/');
  const vehicle = page.getByRole('button', { name: /Straßenbahn 3 nach Wilder Mann/ });
  await vehicle.dispatchEvent('click');
  const sheet = page.getByRole('dialog', { name: 'Fahrzeug' });
  await expect(sheet).toContainText('Wilder Mann');
  await expect(sheet).toContainText('Hauptbahnhof');
  await expect(sheet).toContainText('Echtzeit');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('Suche nach Haltestelle zeigt Abfahrten', async ({ page }) => {
  await page.goto('/');
  const search = page.getByRole('combobox');
  await search.fill('postpl');
  await page.getByRole('option', { name: /Postplatz/ }).click();
  const sheet = page.getByRole('dialog', { name: /Haltestelle Postplatz/ });
  await expect(sheet).toContainText('Johannstadt');
  await expect(sheet).toContainText('Steig 4');
});

test('Filter lässt sich öffnen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Filter/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filter' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('Straßenbahn').first()).toBeVisible();
});
