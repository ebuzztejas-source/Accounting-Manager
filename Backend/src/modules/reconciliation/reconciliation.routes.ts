import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  adjustmentController,
  completeController,
  createReconciliationController,
  getReconciliationController,
  listReconciliationsController,
  matchController,
  reportController,
  suggestionsController,
  unmatchController,
} from './reconciliation.controller.js';

export function createReconciliationRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.post(
    '/bank/reconciliations',
    authenticate,
    requireCompany(executor),
    requirePermission('reconcile_bank'),
    createReconciliationController,
  );
  router.get(
    '/bank/reconciliations',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listReconciliationsController,
  );
  router.get(
    '/bank/reconciliations/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getReconciliationController,
  );
  router.get(
    '/bank/reconciliations/:id/suggestions',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    suggestionsController,
  );
  router.post(
    '/bank/reconciliations/:id/match',
    authenticate,
    requireCompany(executor),
    requirePermission('reconcile_bank'),
    matchController,
  );
  router.delete(
    '/bank/reconciliations/:id/match/:itemId',
    authenticate,
    requireCompany(executor),
    requirePermission('reconcile_bank'),
    unmatchController,
  );
  router.post(
    '/bank/reconciliations/:id/adjustments',
    authenticate,
    requireCompany(executor),
    requirePermission('reconcile_bank'),
    adjustmentController,
  );
  router.post(
    '/bank/reconciliations/:id/complete',
    authenticate,
    requireCompany(executor),
    requirePermission('reconcile_bank'),
    completeController,
  );
  router.get(
    '/bank/reconciliations/:id/report',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    reportController,
  );
  return router;
}
