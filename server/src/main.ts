import { config } from './config.js';
import { buildApp } from './app.js';
import { LiveService } from './service.js';
import { log } from './util/log.js';

const service = new LiveService();
const app = await buildApp(service, { logger: process.env.LOG_REQUESTS === '1' });

await app.listen({ port: config.port, host: config.host });
log.info(`Dresden Live Server läuft auf http://localhost:${config.port}`);
await service.start();

const shutdown = async (sig: string) => {
  log.info(`${sig} empfangen, fahre herunter …`);
  service.stop();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
