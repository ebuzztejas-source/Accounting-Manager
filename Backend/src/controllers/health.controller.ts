import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { checkReadiness, type StorageProbe } from '../services/health.service.js';
import type { Queryable } from '../db.js';

function success(res: Response, data: unknown): void {
  res.json({ data, meta: {} });
}

export function healthController(
  executor: Queryable,
  storageProbe: StorageProbe,
): { health: RequestHandler; ready: RequestHandler } {
  return {
    health: (_req: Request, res: Response) => {
      success(res, { status: 'ok' });
    },
    ready: async (_req: Request, res: Response, next: NextFunction) => {
      try {
        await checkReadiness(executor, storageProbe);
        success(res, { status: 'ready' });
      } catch (error) {
        logger.warn({ err: error }, 'readiness check failed');
        next(
          new AppError('INTERNAL', 'The service is not ready.', {
            httpStatus: 503,
            layer: 'infrastructure',
          }),
        );
      }
    },
  };
}
