import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  addPayItemController,
  createEmployeeController,
  getEmployeeController,
  listEmployeesController,
  listPayItemsController,
  patchEmployeeController,
  terminateEmployeeController,
} from './employees.controller.js';

export function createEmployeesRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/employees',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listEmployeesController,
  );
  router.post(
    '/employees',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    createEmployeeController,
  );
  router.get(
    '/employees/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getEmployeeController,
  );
  router.patch(
    '/employees/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    patchEmployeeController,
  );
  router.post(
    '/employees/:id/terminate',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    terminateEmployeeController,
  );
  router.get(
    '/employees/:id/pay-items',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listPayItemsController,
  );
  router.post(
    '/employees/:id/pay-items',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    addPayItemController,
  );
  return router;
}
