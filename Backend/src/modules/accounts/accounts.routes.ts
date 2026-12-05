import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  accountBalanceController,
  createAccountController,
  deleteAccountController,
  listAccountsController,
  patchAccountController,
} from './accounts.controller.js';

export function createAccountsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/accounts',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listAccountsController,
  );
  router.post(
    '/accounts',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    createAccountController,
  );
  router.patch(
    '/accounts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    patchAccountController,
  );
  router.delete(
    '/accounts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    deleteAccountController,
  );
  router.get(
    '/accounts/:id/balance',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    accountBalanceController,
  );
  return router;
}
