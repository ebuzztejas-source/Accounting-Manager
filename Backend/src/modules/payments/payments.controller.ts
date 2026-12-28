import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import { createPayment, listPayments, voidPayment } from './payments.service.js';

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

export const listPaymentsController = asyncHandler(async (req, res) => {
  const payments = await listPayments(companyId(req), req.query.direction, req.query.year);
  res.json({ data: payments, meta: {} });
});

export const createPaymentController = asyncHandler(async (req, res) => {
  const payment = await createPayment(
    companyId(req),
    requestBody(req),
    metadata(req),
    req.header('Idempotency-Key'),
  );
  res.status(201).json({ data: payment, meta: {} });
});

export const voidPaymentController = asyncHandler(async (req, res) => {
  const payment = await voidPayment(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: payment, meta: {} });
});
