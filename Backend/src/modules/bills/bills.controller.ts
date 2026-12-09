import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createBill,
  deleteBill,
  getBill,
  listBills,
  parseBillQuery,
  patchBill,
  payablesSummary,
  postBill,
  voidBill,
} from './bills.service.js';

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

export const listBillsController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseBillQuery(req.query as Record<string, unknown>);
  const cursor = req.query.cursor;
  const result = await listBills(companyId(req), filters, limit, cursor);
  res.json({
    data: result.bills,
    meta: { nextCursor: result.nextCursor },
  });
});

export const createBillController = asyncHandler(async (req, res) => {
  const bill = await createBill(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: bill, meta: {} });
});

export const getBillController = asyncHandler(async (req, res) => {
  const bill = await getBill(companyId(req), req.params.id ?? '');
  res.json({ data: bill, meta: {} });
});

export const patchBillController = asyncHandler(async (req, res) => {
  const bill = await patchBill(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: bill, meta: {} });
});

export const postBillController = asyncHandler(async (req, res) => {
  const bill = await postBill(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: bill, meta: {} });
});

export const voidBillController = asyncHandler(async (req, res) => {
  const bill = await voidBill(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: bill, meta: {} });
});

export const payablesSummaryController = asyncHandler(async (req, res) => {
  const summary = await payablesSummary(companyId(req));
  res.json({ data: summary, meta: {} });
});

export const deleteBillController = asyncHandler(async (req, res) => {
  await deleteBill(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});
