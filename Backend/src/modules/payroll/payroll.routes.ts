import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  approveRunController,
  createRunController,
  getRunController,
  listRunsController,
  patchItemController,
  payRunController,
  payrollRegisterController,
  payslipController,
  recalculateRunController,
  statutoryReportController,
  voidRunController,
} from './payroll.controller.js';

export function createPayrollRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/payroll/runs',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listRunsController,
  );
  router.post(
    '/payroll/runs',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    createRunController,
  );
  router.get(
    '/payroll/reports/register',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    payrollRegisterController,
  );
  router.get(
    '/payroll/reports/statutory',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    statutoryReportController,
  );
  router.get(
    '/payroll/runs/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getRunController,
  );
  router.patch(
    '/payroll/runs/:id/items/:itemId',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    patchItemController,
  );
  router.post(
    '/payroll/runs/:id/recalculate',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    recalculateRunController,
  );
  router.post(
    '/payroll/runs/:id/approve',
    authenticate,
    requireCompany(executor),
    requirePermission('approve_payroll'),
    approveRunController,
  );
  router.post(
    '/payroll/runs/:id/pay',
    authenticate,
    requireCompany(executor),
    requirePermission('mark_payroll_paid'),
    payRunController,
  );
  router.post(
    '/payroll/runs/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    voidRunController,
  );
  router.get(
    '/payroll/runs/:id/payslips/:employeeId',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    payslipController,
  );
  return router;
}
