/**
 * Erzeugt web/public/icons/favicon.svg: das Bimmel-Logo, ein „B“ in Punktmatrix
 * wie auf den Anzeigetafeln an der Haltestelle. Aufruf: node scripts/gen-logo.mjs
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const B = ['11110', '10001', '10001', '11110', '10001', '10001', '11110'];
const cell = 40;
const x0 = 256 - 2 * cell;
const y0 = 256 - 3 * cell;
let lit = '';
let dim = '';
B.forEach((row, y) =>
  [...row].forEach((c, x) => {
    const dot = `<circle cx="${x0 + x * cell}" cy="${y0 + y * cell}" r="15"/>`;
    if (c === '1') lit += dot;
    else dim += dot;
  }),
);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <title>Bimmel</title>
  <rect width="512" height="512" rx="112" fill="#17130E"/>
  <rect id="panel" x="96" y="96" width="320" height="320" rx="36" fill="#0D0A07"/>
  <g id="dim" fill="#2A2117">${dim}</g>
  <g id="lit" fill="#FFA726">${lit}</g>
</svg>
`;
writeFileSync(path.join(root, 'web/public/icons/favicon.svg'), svg);
console.log('✓ web/public/icons/favicon.svg');

// Wortmarke „BIMMEL“ in Punktmatrix (Farbe über currentColor)
const G = {
  B,
  I: ['111', '010', '010', '010', '010', '010', '111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
};
let x = 0;
let dots = '';
for (const ch of 'BIMMEL') {
  G[ch].forEach((row, y) =>
    [...row].forEach((c, cx) => {
      if (c === '1') dots += `<circle cx="${(x + cx) * 10 + 5}" cy="${y * 10 + 5}" r="4"/>`;
    }),
  );
  x += G[ch][0].length + 1;
}
const w = (x - 1) * 10;
const word = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 70" fill="currentColor"><title>Bimmel</title>${dots}</svg>\n`;
writeFileSync(path.join(root, 'web/public/icons/wordmark.svg'), word);
console.log('✓ web/public/icons/wordmark.svg');
