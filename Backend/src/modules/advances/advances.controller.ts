import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import { createAdvance, listAdvances, parseAdvanceQuery } from './advances.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function metadata(req: Request): RequestMetadata & { actorUserId: string } {
  const actorUserId = req.auth?.userId;
  if (!actorUserId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const listAdvancesController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseAdvanceQuery(req.query as Record<string, unknown>);
  const result = await listAdvances(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.advances, meta: { nextCursor: result.nextCursor } });
});

export const createAdvanceController = asyncHandler(async (req, res) => {
  const advance = await createAdvance(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: advance, meta: {} });
});
