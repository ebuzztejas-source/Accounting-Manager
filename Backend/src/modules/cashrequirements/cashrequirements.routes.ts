import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  approveRequirementController,
  convertRequirementController,
  getRequirementController,
  listRequirementsController,
  rejectRequirementController,
} from './cashrequirements.controller.js';

export function createCashRequirementsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/cash-requirements',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listRequirementsController,
  );
  router.get(
    '/cash-requirements/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getRequirementController,
  );
  router.post(
    '/cash-requirements/:id/approve',
    authenticate,
    requireCompany(executor),
    requirePermission('approve_voucher'),
    approveRequirementController,
  );
  router.post(
    '/cash-requirements/:id/reject',
    authenticate,
    requireCompany(executor),
    requirePermission('approve_voucher'),
    rejectRequirementController,
  );
  router.post(
    '/cash-requirements/:id/convert',
    authenticate,
    requireCompany(executor),
    requirePermission('approve_voucher'),
    convertRequirementController,
  );
  return router;
}
