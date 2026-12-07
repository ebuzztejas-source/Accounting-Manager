import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  completeReconciliation,
  createAdjustment,
  createReconciliation,
  getReconciliation,
  getSuggestions,
  listReconciliations,
  matchLines,
  reconciliationReport,
  unmatchItem,
} from './reconciliation.service.js';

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

export const createReconciliationController = asyncHandler(async (req, res) => {
  const data = await createReconciliation(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data, meta: {} });
});

export const listReconciliationsController = asyncHandler(async (req, res) => {
  const data = await listReconciliations(companyId(req));
  res.json({ data, meta: {} });
});

export const getReconciliationController = asyncHandler(async (req, res) => {
  const data = await getReconciliation(companyId(req), req.params.id!);
  res.json({ data, meta: {} });
});

export const suggestionsController = asyncHandler(async (req, res) => {
  const autoApply = req.query.autoApply === 'true' || req.query.autoApply === '1';
  const data = await getSuggestions(companyId(req), req.params.id!, autoApply, metadata(req));
  res.json({ data, meta: {} });
});

export const matchController = asyncHandler(async (req, res) => {
  const data = await matchLines(companyId(req), req.params.id!, requestBody(req), metadata(req));
  res.json({ data, meta: {} });
});

export const unmatchController = asyncHandler(async (req, res) => {
  const data = await unmatchItem(companyId(req), req.params.id!, req.params.itemId!, metadata(req));
  res.json({ data, meta: {} });
});

export const adjustmentController = asyncHandler(async (req, res) => {
  const data = await createAdjustment(companyId(req), req.params.id!, requestBody(req), metadata(req));
  res.json({ data, meta: {} });
});

export const completeController = asyncHandler(async (req, res) => {
  const data = await completeReconciliation(companyId(req), req.params.id!, metadata(req));
  res.json({ data, meta: {} });
});

export const reportController = asyncHandler(async (req, res) => {
  const data = await reconciliationReport(companyId(req), req.params.id!);
  res.json({ data, meta: {} });
});
