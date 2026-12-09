import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createInvoice,
  deleteInvoice,
  getInvoice,
  listInvoices,
  parseInvoiceQuery,
  patchInvoice,
  postInvoice,
  voidInvoice,
} from './invoices.service.js';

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

export const listInvoicesController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseInvoiceQuery(req.query as Record<string, unknown>);
  const result = await listInvoices(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.invoices, meta: { nextCursor: result.nextCursor } });
});

export const createInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await createInvoice(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: invoice, meta: {} });
});

export const getInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await getInvoice(companyId(req), req.params.id ?? '');
  res.json({ data: invoice, meta: {} });
});

export const patchInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await patchInvoice(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: invoice, meta: {} });
});

export const postInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await postInvoice(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: invoice, meta: {} });
});

export const voidInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await voidInvoice(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: invoice, meta: {} });
});

export const deleteInvoiceController = asyncHandler(async (req, res) => {
  await deleteInvoice(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});
