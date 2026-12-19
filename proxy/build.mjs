// Baut den Proxy als einzelne Datei (zum Einfügen im Cloudflare-Dashboard bzw. für Deno Deploy).
import { build } from 'esbuild';
const common = {
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  minify: false,
  legalComments: 'none',
};
await build({
  ...common,
  entryPoints: ['proxy/src/worker.ts'],
  outfile: 'proxy/dist/rt-proxy-cloudflare.js',
});
await build({
  ...common,
  entryPoints: ['proxy/src/deno.ts'],
  outfile: 'proxy/dist/rt-proxy-deno.js',
});
console.log('proxy/dist gebaut');
