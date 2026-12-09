import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createBillController,
  deleteBillController,
  getBillController,
  listBillsController,
  patchBillController,
  payablesSummaryController,
  postBillController,
  voidBillController,
} from './bills.controller.js';

export function createBillsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/payables/summary',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    payablesSummaryController,
  );
  router.get(
    '/bills',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listBillsController,
  );
  router.post(
    '/bills',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    createBillController,
  );
  router.get(
    '/bills/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getBillController,
  );
  router.patch(
    '/bills/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchBillController,
  );
  router.post(
    '/bills/:id/post',
    authenticate,
    requireCompany(executor),
    requirePermission('post_document'),
    postBillController,
  );
  router.post(
    '/bills/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidBillController,
  );
  router.delete(
    '/bills/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteBillController,
  );
  return router;
}
