import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  approveVoucher,
  createVoucher,
  deleteVoucher,
  getVoucher,
  listVouchers,
  parseVoucherQuery,
  patchVoucher,
  payVoucher,
  voidVoucher,
} from './vouchers.service.js';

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

export const listVouchersController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseVoucherQuery(req.query as Record<string, unknown>);
  const result = await listVouchers(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.vouchers, meta: { nextCursor: result.nextCursor } });
});

export const createVoucherController = asyncHandler(async (req, res) => {
  const voucher = await createVoucher(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: voucher, meta: {} });
});

export const getVoucherController = asyncHandler(async (req, res) => {
  const voucher = await getVoucher(companyId(req), req.params.id ?? '');
  res.json({ data: voucher, meta: {} });
});

export const patchVoucherController = asyncHandler(async (req, res) => {
  const voucher = await patchVoucher(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: voucher, meta: {} });
});

export const approveVoucherController = asyncHandler(async (req, res) => {
  const voucher = await approveVoucher(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: voucher, meta: {} });
});

export const payVoucherController = asyncHandler(async (req, res) => {
  const voucher = await payVoucher(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: voucher, meta: {} });
});

export const voidVoucherController = asyncHandler(async (req, res) => {
  const voucher = await voidVoucher(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: voucher, meta: {} });
});

export const deleteVoucherController = asyncHandler(async (req, res) => {
  await deleteVoucher(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});
