import express from 'express';
import { authenticate, exportLimiter, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  billPdfController,
  createExportController,
  expensePdfController,
  getExportJobController,
  invoicePdfController,
  payslipPdfController,
  quotationPdfController,
  voucherPdfController,
} from './exports.controller.js';

export function createExportsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  const exportGuard = [
    authenticate,
    requireCompany(executor),
    requirePermission('reports.export'),
    exportLimiter,
  ];
  const docGuard = [authenticate, requireCompany(executor), requirePermission('view_data')];

  router.post('/exports', ...exportGuard, createExportController);
  router.get('/exports/:jobId', ...exportGuard, getExportJobController);

  router.get('/invoices/:id/pdf', ...docGuard, invoicePdfController);
  router.get('/quotations/:id/pdf', ...docGuard, quotationPdfController);
  router.get('/bills/:id/pdf', ...docGuard, billPdfController);
  router.get('/cash-vouchers/:id/pdf', ...docGuard, voucherPdfController);
  router.get('/expenses/:id/pdf', ...docGuard, expensePdfController);
  router.get('/payroll/runs/:id/payslips/:employeeId/pdf', ...docGuard, payslipPdfController);
  return router;
}
