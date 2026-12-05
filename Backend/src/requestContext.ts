import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from './logger.js';

export interface RequestState {
  requestId: string;
  userId?: string;
  companyId?: string;
  queryCount: number;
  dbMs: number;
}

export const requestStorage = new AsyncLocalStorage<RequestState>();

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const forwardedId = req.header('X-Request-Id')?.trim();
  const requestId = forwardedId || randomUUID();
  const state: RequestState = { requestId, queryCount: 0, dbMs: 0 };
  const startedAt = performance.now();

  res.setHeader('X-Request-Id', requestId);
  const originalEnd = res.end.bind(res);
  res.end = ((...args: Parameters<Response['end']>) => {
    if (process.env.NODE_ENV === 'test') {
      res.setHeader('X-Query-Count', String(state.queryCount));
    }
    return originalEnd(...args);
  }) as Response['end'];

  res.on('finish', () => {
    logger.info(
      {
        requestId,
        userId: state.userId ?? null,
        companyId: state.companyId ?? null,
        method: req.method,
        route: `${req.baseUrl}${req.route?.path ?? req.path}`,
        status: res.statusCode,
        durationMs: Number((performance.now() - startedAt).toFixed(2)),
        dbMs: Number(state.dbMs.toFixed(2)),
        queryCount: state.queryCount,
      },
      'request completed',
    );
  });

  requestStorage.run(state, next);
}
