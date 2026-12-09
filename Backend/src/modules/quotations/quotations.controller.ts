import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  acceptQuotation,
  convertQuotation,
  createQuotation,
  deleteQuotation,
  getQuotation,
  listQuotations,
  parseQuotationQuery,
  patchQuotation,
  rejectQuotation,
  sendQuotation,
} from './quotations.service.js';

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

export const listQuotationsController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseQuotationQuery(req.query as Record<string, unknown>);
  const quotations = await listQuotations(companyId(req), filters, limit);
  res.json({ data: quotations, meta: {} });
});

export const createQuotationController = asyncHandler(async (req, res) => {
  const quotation = await createQuotation(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: quotation, meta: {} });
});

export const getQuotationController = asyncHandler(async (req, res) => {
  const quotation = await getQuotation(companyId(req), req.params.id ?? '');
  res.json({ data: quotation, meta: {} });
});

export const patchQuotationController = asyncHandler(async (req, res) => {
  const quotation = await patchQuotation(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: quotation, meta: {} });
});

function transitionController(
  action: (
    companyId: string,
    id: string,
    metadata: RequestMetadata & { actorUserId: string },
  ) => Promise<unknown>,
) {
  return asyncHandler(async (req, res) => {
    const quotation = await action(companyId(req), req.params.id ?? '', metadata(req));
    res.json({ data: quotation, meta: {} });
  });
}

export const sendQuotationController = transitionController(sendQuotation);
export const acceptQuotationController = transitionController(acceptQuotation);
export const rejectQuotationController = transitionController(rejectQuotation);

export const convertQuotationController = asyncHandler(async (req, res) => {
  const result = await convertQuotation(companyId(req), req.params.id ?? '', metadata(req));
  res.status(201).json({ data: result, meta: {} });
});

export const deleteQuotationController = asyncHandler(async (req, res) => {
  await deleteQuotation(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});
