import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createAdvanceController,
  listAdvancesController,
} from './advances.controller.js';

export function createAdvancesRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/salary-advances',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listAdvancesController,
  );
  router.post(
    '/salary-advances',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_payroll'),
    createAdvanceController,
  );
  return router;
}
