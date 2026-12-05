import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  accountLedgerController,
  contactLedgerController,
  createJournalEntryController,
  getJournalEntryController,
  listJournalEntriesController,
  postOpeningBalancesController,
  projectLedgerController,
  reverseJournalEntryController,
  trialBalanceController,
} from './ledger.controller.js';

export function createLedgerRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.post(
    '/journal-entries',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_journal'),
    createJournalEntryController,
  );
  router.get(
    '/journal-entries',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listJournalEntriesController,
  );
  router.get(
    '/journal-entries/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getJournalEntryController,
  );
  router.post(
    '/journal-entries/:id/reverse',
    authenticate,
    requireCompany(executor),
    requirePermission('reverse_journal'),
    reverseJournalEntryController,
  );
  router.post(
    '/opening-balances',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_journal'),
    postOpeningBalancesController,
  );
  router.get(
    '/ledger/accounts/:accountId',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    accountLedgerController,
  );
  router.get(
    '/ledger/contacts/:contactId',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    contactLedgerController,
  );
  router.get(
    '/ledger/projects/:projectId',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    projectLedgerController,
  );
  router.get(
    '/reports/trial-balance',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    trialBalanceController,
  );
  return router;
}
