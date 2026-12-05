import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  ageingPayablesController,
  ageingReceivablesController,
  balanceSheetController,
  balancesOwedController,
  cashPositionController,
  dashboardController,
  profitLossController,
  vatReportController,
} from './reports.controller.js';

export function createReportsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  const guard = [authenticate, requireCompany(executor), requirePermission('view_reports')];

  router.get('/reports/profit-loss', ...guard, profitLossController);
  router.get('/reports/balance-sheet', ...guard, balanceSheetController);
  router.get('/reports/vat', ...guard, vatReportController);
  router.get('/reports/ageing/receivables', ...guard, ageingReceivablesController);
  router.get('/reports/ageing/payables', ...guard, ageingPayablesController);
  router.get('/reports/balances-owed', ...guard, balancesOwedController);
  router.get('/reports/cash-position', ...guard, cashPositionController);
  router.get('/dashboard', ...guard, dashboardController);
  return router;
}
