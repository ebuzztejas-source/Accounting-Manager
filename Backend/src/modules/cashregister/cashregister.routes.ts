import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  deleteRegisterDayController,
  listRegisterDaysController,
  upsertRegisterDayController,
} from './cashregister.controller.js';

export function createCashRegisterRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/cash-register/days',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listRegisterDaysController,
  );
  router.put(
    '/cash-register/days/:date',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    upsertRegisterDayController,
  );
  router.delete(
    '/cash-register/days/:date',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteRegisterDayController,
  );
  return router;
}
