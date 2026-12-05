import { createApp } from './src/app.js';
import { env, requireDatabaseUrl } from './src/config/env.js';
import { logger } from './src/logger.js';
import { warnIfStatutoryRatesStale } from './src/modules/payroll/rates-check.js';
import { startExportWorker } from './src/jobs/worker.js';

requireDatabaseUrl();
await warnIfStatutoryRatesStale();
startExportWorker();

const server = createApp().listen(env.port, () => {
  logger.info({ port: env.port }, 'backend listening');
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'backend shutting down');
  server.close((error) => {
    if (error) {
      logger.error({ err: error }, 'backend shutdown failed');
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));