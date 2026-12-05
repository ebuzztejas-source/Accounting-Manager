import express from 'express';
import type { Application, Router } from 'express';
import { env } from './config/env.js';
import { pool, type Queryable } from './db.js';
import { AppError, errorHandler } from './errors.js';
import { healthController } from './controllers/health.controller.js';
import { requestContext } from './requestContext.js';
import { createApiRouter } from './modules/api.routes.js';

export interface AppOptions {
  executor?: Queryable;
  storageProbe?: () => Promise<void>;
  apiRouter?: Router;
}

async function probeStorage(): Promise<void> {
  if (!env.supabaseUrl || !env.supabasePublishableKey) {
    throw new Error('Supabase Storage configuration is incomplete.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.storageTimeoutMs);
  try {
    const response = await fetch(`${env.supabaseUrl.replace(/\/$/, '')}/storage/v1/bucket`, {
      method: 'GET',
      headers: {
        apikey: env.supabasePublishableKey,
        Authorization: `Bearer ${env.supabasePublishableKey}`,
      },
      signal: controller.signal,
    });
    if (response.status >= 500) {
      throw new Error(`Storage returned HTTP ${response.status}.`);
    }
    await response.body?.cancel();
  } finally {
    clearTimeout(timeout);
  }
}

export function createApp(options: AppOptions = {}): Application {
  const app = express();
  const executor = options.executor ?? pool;
  const storageProbe = options.storageProbe ?? probeStorage;
  const apiRouter = options.apiRouter ?? createApiRouter(executor);
  const health = healthController(executor, storageProbe);

  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', health.health);
  app.get('/ready', health.ready);

  app.use('/api/v1', apiRouter);
  app.use('/api/v1', (_req, _res, next) => {
    next(
      new AppError('NOT_FOUND', 'The requested API route was not found.', {
        layer: 'route',
      }),
    );
  });

  app.use((_req, _res, next) => {
    next(new AppError('NOT_FOUND', 'The requested route was not found.', { layer: 'route' }));
  });
  app.use(errorHandler);

  return app;
}

export { probeStorage };
