/**
 * Rendert die PWA-Icons aus web/public/icons/favicon.svg mit Chromium.
 * Aufruf: node scripts/gen-icons.mjs
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'web/public/icons');
const svg = readFileSync(path.join(dir, 'favicon.svg'), 'utf8');

const targets = [
  { file: 'icon-192.png', size: 192, pad: 0, bg: 'transparent' },
  { file: 'icon-512.png', size: 512, pad: 0, bg: 'transparent' },
  // maskable: Motiv in der sicheren Zone (80 %), randlos dunkel
  { file: 'icon-maskable-512.png', size: 512, pad: 0.12, bg: '#17130E', square: true },
  { file: 'apple-touch-icon.png', size: 180, pad: 0, bg: '#17130E', square: true },
];

// CHROMIUM_PATH erlaubt einen vorinstallierten Browser (z. B. in CI-Containern)
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const t of targets) {
  const inner = t.size * (1 - 2 * t.pad);
  let markup = svg;
  if (t.square) markup = markup.replace('rx="112"', 'rx="0"');
  await page.setViewportSize({ width: t.size, height: t.size });
  await page.setContent(
    `<html><body style="margin:0;background:${t.bg};display:grid;place-items:center;width:${t.size}px;height:${t.size}px">
      <div style="width:${inner}px;height:${inner}px">${markup.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div>
    </body></html>`,
  );
  await page.screenshot({ path: path.join(dir, t.file), omitBackground: t.bg === 'transparent' });
  console.log('✓', t.file);
}
await browser.close();
