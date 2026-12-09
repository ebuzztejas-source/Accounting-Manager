import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createExpense,
  deleteExpense,
  getExpense,
  listExpenses,
  parseExpenseQuery,
  patchExpense,
  postExpense,
  voidExpense,
} from './expenses.service.js';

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

export const listExpensesController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseExpenseQuery(req.query as Record<string, unknown>);
  const result = await listExpenses(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.expenses, meta: { nextCursor: result.nextCursor } });
});

export const createExpenseController = asyncHandler(async (req, res) => {
  const expense = await createExpense(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: expense, meta: {} });
});

export const getExpenseController = asyncHandler(async (req, res) => {
  const expense = await getExpense(companyId(req), req.params.id ?? '');
  res.json({ data: expense, meta: {} });
});

export const patchExpenseController = asyncHandler(async (req, res) => {
  const expense = await patchExpense(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: expense, meta: {} });
});

export const postExpenseController = asyncHandler(async (req, res) => {
  const expense = await postExpense(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: expense, meta: {} });
});

export const voidExpenseController = asyncHandler(async (req, res) => {
  const expense = await voidExpense(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: expense, meta: {} });
});

export const deleteExpenseController = asyncHandler(async (req, res) => {
  await deleteExpense(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});
