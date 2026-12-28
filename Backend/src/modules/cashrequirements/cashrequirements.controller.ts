import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  convertRequirement,
  getRequirement,
  listRequirements,
  setRequirementStatus,
} from './cashrequirements.service.js';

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

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export const listRequirementsController = asyncHandler(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const status = optionalString(q.status);
  const search = optionalString(q.q);
  const rawLimit = q.limit === undefined ? 100 : Number(q.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 500) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 500.', {
      layer: 'route/validation',
    });
  }
  let year: number | undefined;
  if (q.year !== undefined && q.year !== '' && q.year !== null) {
    const y = Number(q.year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
        layer: 'route/validation',
      });
    }
    year = y;
  }
  const items = await listRequirements(companyId(req), {
    status,
    q: search,
    limit: rawLimit,
    year,
  });
  res.json({ data: items, meta: {} });
});

export const getRequirementController = asyncHandler(async (req, res) => {
  const item = await getRequirement(companyId(req), req.params.id ?? '');
  res.json({ data: item, meta: {} });
});

export const approveRequirementController = asyncHandler(async (req, res) => {
  const item = await setRequirementStatus(
    companyId(req),
    req.params.id ?? '',
    'approved',
    metadata(req),
  );
  res.json({ data: item, meta: {} });
});

export const rejectRequirementController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const item = await setRequirementStatus(
    companyId(req),
    req.params.id ?? '',
    'rejected',
    metadata(req),
    optionalString(body.reason),
  );
  res.json({ data: item, meta: {} });
});

export const convertRequirementController = asyncHandler(async (req, res) => {
  const result = await convertRequirement(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: result, meta: {} });
});
