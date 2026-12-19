/** Einstieg für Deno Deploy: `deno run --allow-net --allow-env dist/rt-proxy-deno.js` */
import handler, { type Env } from './worker';

declare const Deno: {
  env: { get(k: string): string | undefined };
  serve(h: (req: Request) => Response | Promise<Response>): void;
};

const env: Env = {
  RT_URL: Deno.env.get('RT_URL'),
  TRIPS_URL: Deno.env.get('TRIPS_URL'),
  FILTER: Deno.env.get('FILTER'),
  ALLOW_ORIGIN: Deno.env.get('ALLOW_ORIGIN'),
};
Deno.serve((req) => handler.fetch(req, env));
