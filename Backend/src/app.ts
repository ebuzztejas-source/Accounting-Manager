import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import type { Application, Router } from 'express';
import { env } from './config/env.js';
import { pool, type Queryable } from './db.js';
import { AppError, errorHandler } from './errors.js';
import { healthController } from './controllers/health.controller.js';
import { requestContext } from './requestContext.js';
import { createApiRouter } from './modules/api.routes.js';
import { buildOpenApiSpec, collectRoutes } from './openapi.js';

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
  // Behind Render/Vercel proxies: trust the first hop so req.ip, rate limits
  // and audit logs see the real client IP instead of the load balancer's.
  app.set('trust proxy', 1);
  const executor = options.executor ?? pool;
  const storageProbe = options.storageProbe ?? probeStorage;
  const apiRouter = options.apiRouter ?? createApiRouter(executor);
  const health = healthController(executor, storageProbe);

  app.disable('x-powered-by');
  app.use(helmet());
  // CORS allow-list: CORS_ORIGINS in production (never a wildcard), permissive
  // only outside production for local development.
  const corsOrigin =
    env.nodeEnv === 'production'
      ? env.corsOrigins.length
        ? env.corsOrigins
        : false
      : env.corsOrigins.length
        ? env.corsOrigins
        : true;
  app.use(cors({ origin: corsOrigin }));
  app.use(compression());
  app.use(requestContext);
  app.use(express.json({ limit: '1mb' }));

  const spec = buildOpenApiSpec(collectRoutes(apiRouter, '/api/v1'));
  app.get('/openapi.json', (_req, res) => {
    res.json(spec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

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
