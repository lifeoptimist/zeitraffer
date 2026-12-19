/**
 * Rendert die Android-Launcher-Icons aus web/public/icons/favicon.svg.
 * Aufruf: CHROMIUM_PATH=… node scripts/gen-android-icons.mjs
 */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const res = path.join(root, 'android/res');
const svg = readFileSync(path.join(root, 'web/public/icons/favicon.svg'), 'utf8');

// Motiv ohne Hintergrund (Vordergrund des Adaptive Icons, Hintergrund ist Gelb)
const glyph = svg.replace(/<rect width="512" height="512"[^>]*\/>/, '');
// Einfarbig für Themen-Icons (Android 13+): Aussparungen werden transparent
const mono = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><mask id="m">
    <rect width="512" height="512" fill="#fff"/>
    <rect x="166" y="166" width="180" height="180" rx="38" fill="#000" stroke="#000" stroke-width="22"/>
  </mask>
  <mask id="a">
    <rect width="512" height="512" fill="#fff"/>
    <path d="M310 202 L 204 248 L 248 262 L 262 306 Z" fill="#000" stroke="#000" stroke-width="10" stroke-linejoin="round"/>
  </mask></defs>
  <path d="M60 404 C 170 404, 190 300, 256 256 S 360 108, 452 108" fill="none" stroke="#000" stroke-width="34" stroke-linecap="round" mask="url(#m)"/>
  <rect x="166" y="166" width="180" height="180" rx="38" fill="#000" mask="url(#a)"/>
</svg>`;

const legacy = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function render(markup, size, inner, file) {
  mkdirSync(path.dirname(file), { recursive: true });
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent;display:grid;place-items:center;width:${size}px;height:${size}px">
      ${markup.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}
    </body></html>`,
  );
  await page.screenshot({ path: file, omitBackground: true });
  console.log('✓', path.relative(root, file));
}

for (const [dpi, size] of legacy) {
  // Klassisches Icon: abgerundetes Quadrat mit etwas Rand (wie Material-Vorgabe)
  await render(svg, size, Math.round(size * 0.92), path.join(res, `mipmap-${dpi}/ic_launcher.png`));
}
// Adaptive Icon: 108 dp Fläche, Motiv in der sicheren Zone (Strecke darf über den Rand laufen)
await render(glyph, 432, 310, path.join(res, 'mipmap-xxxhdpi/ic_launcher_fg.png'));
await render(mono, 432, 310, path.join(res, 'mipmap-xxxhdpi/ic_launcher_mono.png'));
await browser.close();

copyFileSync(path.join(root, 'web/public/icons/icon-192.png'), path.join(root, 'android/assets/icon.png'));
console.log('✓ android/assets/icon.png');
