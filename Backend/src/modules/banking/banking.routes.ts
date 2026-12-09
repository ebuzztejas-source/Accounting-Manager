import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import { singleFile } from '../../lib/multipart.js';
import type { Queryable } from '../../db.js';
import {
  bankRegisterController,
  createBankAccountController,
  createTransferController,
  getBankAccountController,
  importStatementController,
  listBankAccountsController,
  listStatementLinesController,
  listTransfersController,
  patchBankAccountController,
  previewStatementController,
  voidTransferController,
} from './banking.controller.js';

export function createBankingRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/bank-accounts',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listBankAccountsController,
  );
  router.post(
    '/bank-accounts',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    createBankAccountController,
  );
  router.get(
    '/bank-accounts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getBankAccountController,
  );
  router.patch(
    '/bank-accounts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    patchBankAccountController,
  );
  router.get(
    '/bank-accounts/:id/register',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    bankRegisterController,
  );
  router.get(
    '/bank-transfers',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listTransfersController,
  );
  router.post(
    '/bank-transfers',
    authenticate,
    requireCompany(executor),
    requirePermission('post_document'),
    createTransferController,
  );
  router.post(
    '/bank-transfers/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidTransferController,
  );
  router.post(
    '/bank/statements/preview',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    singleFile('file'),
    previewStatementController,
  );
  router.post(
    '/bank/statements',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    singleFile('file'),
    importStatementController,
  );
  router.get(
    '/bank/statements/:id/lines',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listStatementLinesController,
  );
  return router;
}
