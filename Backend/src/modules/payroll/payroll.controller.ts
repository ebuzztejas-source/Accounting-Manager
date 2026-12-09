import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  approveRun,
  createRun,
  deleteRun,
  getPayslip,
  getRun,
  listRuns,
  patchItem,
  payRun,
  payrollRegister,
  recalculateRun,
  statutoryReport,
  voidRun,
} from './payroll.service.js';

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

function periodParams(query: Record<string, unknown>): { year: number; month: number } {
  const year = Number(query.year);
  const month = Number(query.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', { layer: 'route/validation' });
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new AppError('VALIDATION_ERROR', 'month must be between 1 and 12.', {
      layer: 'route/validation',
    });
  }
  return { year, month };
}

export const listRunsController = asyncHandler(async (req, res) => {
  const result = await listRuns(companyId(req), req.query.year, req.query.cursor);
  res.json({ data: result.runs, meta: { nextCursor: result.nextCursor } });
});

export const createRunController = asyncHandler(async (req, res) => {
  const run = await createRun(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: run, meta: {} });
});

export const getRunController = asyncHandler(async (req, res) => {
  const run = await getRun(companyId(req), req.params.id ?? '');
  res.json({ data: run, meta: {} });
});

export const patchItemController = asyncHandler(async (req, res) => {
  const run = await patchItem(
    companyId(req),
    req.params.id ?? '',
    req.params.itemId ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: run, meta: {} });
});

export const recalculateRunController = asyncHandler(async (req, res) => {
  const run = await recalculateRun(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: run, meta: {} });
});

export const approveRunController = asyncHandler(async (req, res) => {
  const run = await approveRun(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: run, meta: {} });
});

export const payRunController = asyncHandler(async (req, res) => {
  const run = await payRun(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: run, meta: {} });
});

export const voidRunController = asyncHandler(async (req, res) => {
  const run = await voidRun(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: run, meta: {} });
});

export const deleteRunController = asyncHandler(async (req, res) => {
  await deleteRun(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});

export const payslipController = asyncHandler(async (req, res) => {
  const payslip = await getPayslip(
    companyId(req),
    req.params.id ?? '',
    req.params.employeeId ?? '',
  );
  res.json({ data: payslip, meta: {} });
});

export const payrollRegisterController = asyncHandler(async (req, res) => {
  const { year, month } = periodParams(req.query as Record<string, unknown>);
  const register = await payrollRegister(companyId(req), year, month);
  res.json({ data: register, meta: {} });
});

export const statutoryReportController = asyncHandler(async (req, res) => {
  const { year, month } = periodParams(req.query as Record<string, unknown>);
  const report = await statutoryReport(companyId(req), year, month);
  res.json({ data: report, meta: {} });
});
