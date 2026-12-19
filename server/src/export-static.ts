/**
 * `npm run export -- <ziel>` – schreibt den Fahrplanauszug als statische Dateien
 * für die Handy-Version (GitHub Pages):
 *   <ziel>/data/model.json    kompaktes Modell (Format: core/modelData.ts)
 *   <ziel>/data/meta.json     Linien, Haltestellen, Quellen
 *   <ziel>/data/network.json  Liniennetz (GeoJSON)
 *   <ziel>/data/version.json  Stand, Gültigkeit, Exportzeit
 *   <ziel>/data/trips.txt     Fahrt-IDs (eine je Zeile) für den Echtzeit-Proxy
 * Lädt/baut die Datenbank vorher bei Bedarf (wie `npm run import`).
 *
 * --public: ohne Daten aus dem städtischen Liniennetz (Lizenz ungeklärt) –
 * für die öffentliche Verteilung. Die Handy-Version lädt es selbst nach.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stripCityData } from './core/cityShapes.js';
import { loadModel } from './core/model.js';
import { toRaw } from './core/modelData.js';
import { buildMeta, buildNetwork } from './core/views.js';
import { paths, updateSchedule } from './gtfs/updater.js';
import { loadOsmLines } from './gtfs/osm.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'static-data');
  if (!args.includes('--no-update')) console.log((await updateSchedule()).message);

  const t0 = Date.now();
  const model = loadModel(paths.db());
  const isPublic = args.includes('--public');
  if (isPublic) stripCityData(model, await loadOsmLines([]));
  const dir = path.join(out, 'data');
  await mkdir(dir, { recursive: true });
  const files: [string, unknown][] = [
    ['model.json', toRaw(model)],
    ['meta.json', buildMeta(model)],
    ['network.json', buildNetwork(model)],
    [
      'version.json',
      {
        version: model.version,
        importedAt: model.importedAt,
        validFrom: model.validFrom,
        validUntil: model.validUntil,
        exportedAt: Date.now(),
        trips: model.trips.size,
        cityData: !isPublic,
      },
    ],
  ];
  for (const [name, data] of files) {
    const json = JSON.stringify(data);
    await writeFile(path.join(dir, name), json);
    console.log(`${name}: ${(json.length / 1e6).toFixed(2)} MB`);
  }
  const ids = [...model.trips.keys()].join('\n');
  await writeFile(path.join(dir, 'trips.txt'), ids);
  console.log(`trips.txt: ${(ids.length / 1e6).toFixed(2)} MB`);
  console.log(`Export nach ${dir} (${Date.now() - t0} ms)`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
