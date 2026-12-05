import type { Request, Response } from 'express';
import { asyncHandler } from '../../lib/asyncHandler.js';
import {
  ageingPayables,
  ageingReceivables,
  balanceSheet,
  balancesOwed,
  cashPosition,
  dashboard,
  profitLoss,
  vatReport,
} from './reports.service.js';

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new Error('companyId missing');
  }
  return id;
}

function queryInput(req: Request): Record<string, unknown> {
  return req.query as Record<string, unknown>;
}

async function sendReport(
  res: Response,
  compute: () => Promise<{ data: unknown; cacheHit: boolean }>,
) {
  const started = performance.now();
  const { data, cacheHit } = await compute();
  const elapsed = performance.now() - started;
  res.set('X-Cache', cacheHit ? 'HIT' : 'MISS');
  res.set('X-Report-Ms', elapsed.toFixed(1));
  res.json({ data, meta: {} });
}

export const profitLossController = asyncHandler(async (req, res) => {
  await sendReport(res, () => profitLoss(companyId(req), queryInput(req)));
});

export const balanceSheetController = asyncHandler(async (req, res) => {
  await sendReport(res, () => balanceSheet(companyId(req), queryInput(req)));
});

export const vatReportController = asyncHandler(async (req, res) => {
  await sendReport(res, () => vatReport(companyId(req), queryInput(req)));
});

export const ageingReceivablesController = asyncHandler(async (req, res) => {
  await sendReport(res, () => ageingReceivables(companyId(req), queryInput(req)));
});

export const ageingPayablesController = asyncHandler(async (req, res) => {
  await sendReport(res, () => ageingPayables(companyId(req), queryInput(req)));
});

export const balancesOwedController = asyncHandler(async (req, res) => {
  await sendReport(res, () => balancesOwed(companyId(req), queryInput(req)));
});

export const cashPositionController = asyncHandler(async (req, res) => {
  await sendReport(res, () => cashPosition(companyId(req), queryInput(req)));
});

export const dashboardController = asyncHandler(async (req, res) => {
  await sendReport(res, () => dashboard(companyId(req)));
});
