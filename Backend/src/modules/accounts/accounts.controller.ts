import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  accountBalance,
  accountContactBalances,
  createAccount,
  deleteAccount,
  listAccounts,
  parseAccountQuery,
  patchAccount,
  type AccountFilters,
} from './accounts.service.js';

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

export const listAccountsController = asyncHandler(async (req, res) => {
  const { filters, cacheKey } = parseAccountQuery(req.query as Record<string, unknown>);
  const accounts = await listAccounts(companyId(req), filters as AccountFilters, cacheKey);
  res.json({ data: accounts, meta: {} });
});

export const createAccountController = asyncHandler(async (req, res) => {
  const account = await createAccount(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: account, meta: {} });
});

export const patchAccountController = asyncHandler(async (req, res) => {
  const account = await patchAccount(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: account, meta: {} });
});

export const deleteAccountController = asyncHandler(async (req, res) => {
  await deleteAccount(companyId(req), req.params.id ?? '', metadata(req));
  res.status(204).end();
});

export const accountBalanceController = asyncHandler(async (req, res) => {
  const balance = await accountBalance(
    companyId(req),
    req.params.id ?? '',
    req.query.asOf,
  );
  res.json({ data: balance, meta: {} });
});

export const accountContactBalancesController = asyncHandler(async (req, res) => {
  const balances = await accountContactBalances(companyId(req), req.params.id ?? '');
  res.json({ data: balances, meta: {} });
});
