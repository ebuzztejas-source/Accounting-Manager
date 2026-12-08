import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  deleteRegisterDay,
  listRegisterDays,
  upsertRegisterDay,
} from './cashregister.service.js';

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

export const listRegisterDaysController = asyncHandler(async (req, res) => {
  const days = await listRegisterDays(
    companyId(req),
    req.query.from,
    req.query.to,
  );
  res.json({ data: days, meta: {} });
});

export const upsertRegisterDayController = asyncHandler(async (req, res) => {
  const day = await upsertRegisterDay(
    companyId(req),
    req.params.date,
    requestBody(req),
    metadata(req),
  );
  res.status(201).json({ data: day, meta: {} });
});

export const deleteRegisterDayController = asyncHandler(async (req, res) => {
  await deleteRegisterDay(companyId(req), req.params.date);
  res.status(204).end();
});
