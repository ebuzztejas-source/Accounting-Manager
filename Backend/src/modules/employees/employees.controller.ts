import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  addPayItem,
  createEmployee,
  getEmployee,
  listEmployees,
  listPayItems,
  parseEmployeeQuery,
  patchEmployee,
  terminateEmployee,
} from './employees.service.js';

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

export const listEmployeesController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseEmployeeQuery(req.query as Record<string, unknown>);
  const result = await listEmployees(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.employees, meta: { nextCursor: result.nextCursor } });
});

export const createEmployeeController = asyncHandler(async (req, res) => {
  const employee = await createEmployee(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: employee, meta: {} });
});

export const getEmployeeController = asyncHandler(async (req, res) => {
  const employee = await getEmployee(companyId(req), req.params.id ?? '');
  res.json({ data: employee, meta: {} });
});

export const patchEmployeeController = asyncHandler(async (req, res) => {
  const employee = await patchEmployee(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: employee, meta: {} });
});

export const terminateEmployeeController = asyncHandler(async (req, res) => {
  const employee = await terminateEmployee(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: employee, meta: {} });
});

export const listPayItemsController = asyncHandler(async (req, res) => {
  const items = await listPayItems(companyId(req), req.params.id ?? '');
  res.json({ data: items, meta: {} });
});

export const addPayItemController = asyncHandler(async (req, res) => {
  const item = await addPayItem(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.status(201).json({ data: item, meta: {} });
});
