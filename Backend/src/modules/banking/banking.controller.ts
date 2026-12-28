import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  bankRegister,
  createBankAccount,
  createTransfer,
  getBankAccount,
  importStatement,
  listBankAccounts,
  listStatementLines,
  listTransfers,
  patchBankAccount,
  previewStatement,
  voidTransfer,
} from './banking.service.js';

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

function uploadedFile(req: Request): Buffer | undefined {
  const file = (req as Request & { file?: { buffer?: Buffer } }).file;
  return file?.buffer;
}

export const listBankAccountsController = asyncHandler(async (req, res) => {
  const result = await listBankAccounts(companyId(req), req.query.isActive, req.query.cursor);
  res.json({ data: result.bankAccounts, meta: { nextCursor: result.nextCursor } });
});

export const createBankAccountController = asyncHandler(async (req, res) => {
  const data = await createBankAccount(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data, meta: {} });
});

export const getBankAccountController = asyncHandler(async (req, res) => {
  const data = await getBankAccount(companyId(req), req.params.id!);
  res.json({ data, meta: {} });
});

export const patchBankAccountController = asyncHandler(async (req, res) => {
  const data = await patchBankAccount(companyId(req), req.params.id!, requestBody(req), metadata(req));
  res.json({ data, meta: {} });
});

export const bankRegisterController = asyncHandler(async (req, res) => {
  const result = await bankRegister(
    companyId(req),
    req.params.id!,
    req.query as Record<string, unknown>,
    req.query.cursor,
  );
  res.json({
    data: result.lines,
    meta: { nextCursor: result.nextCursor, openingBalance: result.openingBalance },
  });
});

export const listTransfersController = asyncHandler(async (req, res) => {
  const result = await listTransfers(
    companyId(req),
    req.query.limit,
    req.query.cursor,
    req.query.year,
  );
  res.json({ data: result.transfers, meta: { nextCursor: result.nextCursor } });
});

export const createTransferController = asyncHandler(async (req, res) => {
  const data = await createTransfer(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data, meta: {} });
});

export const voidTransferController = asyncHandler(async (req, res) => {
  const body =
    typeof req.body === 'object' && req.body !== null && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const data = await voidTransfer(companyId(req), req.params.id ?? '', body, metadata(req));
  res.json({ data, meta: {} });
});

export const previewStatementController = asyncHandler(async (req, res) => {
  const data = await previewStatement(uploadedFile(req));
  res.json({ data, meta: {} });
});

export const importStatementController = asyncHandler(async (req, res) => {
  const fields = (req.body ?? {}) as Record<string, string>;
  const data = await importStatement(companyId(req), uploadedFile(req), fields, metadata(req));
  res.status(201).json({ data, meta: {} });
});

export const listStatementLinesController = asyncHandler(async (req, res) => {
  const result = await listStatementLines(
    companyId(req),
    req.params.id!,
    req.query.status,
    req.query.cursor,
  );
  res.json({ data: result.lines, meta: { nextCursor: result.nextCursor } });
});
