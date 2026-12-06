import { createApp } from './src/app.js';
import { closePool } from './src/db.js';
import { env, requireDatabaseUrl, validateEnv } from './src/config/env.js';
import { logger } from './src/logger.js';
import { warnIfStatutoryRatesStale } from './src/modules/payroll/rates-check.js';
import { startExportWorker, stopExportWorker } from './src/jobs/worker.js';

validateEnv();
requireDatabaseUrl(env.nodeEnv === 'test');
await warnIfStatutoryRatesStale();
startExportWorker();

const app = createApp();
const server = app.listen(env.port, () => {
  logger.info({ port: env.port }, 'backend listening');
});

// Hardening: cap request duration and header wait.
server.requestTimeout = env.requestTimeoutMs;
server.headersTimeout = Math.min(15_000, Math.floor(env.requestTimeoutMs / 2));
server.keepAliveTimeout = 5_000;

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'backend shutting down');
  // Stop the background worker first so no new jobs are claimed.
  stopExportWorker();
  // Stop accepting new connections; in-flight requests finish naturally.
  server.close(async (error) => {
    if (error) {
      logger.error({ err: error }, 'backend shutdown failed');
      process.exitCode = 1;
    }
    try {
      await closePool();
      logger.info('pool closed');
    } catch (poolError) {
      logger.error({ err: poolError }, 'pool close failed');
      process.exitCode = 1;
    }
  });
  // Safety net: force-exit if connections linger.
  setTimeout(() => {
    logger.warn('shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000).unref();
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
