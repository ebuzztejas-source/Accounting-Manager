import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createInvoiceController,
  deleteInvoiceController,
  getInvoiceController,
  listInvoicesController,
  patchInvoiceController,
  postInvoiceController,
  voidInvoiceController,
} from './invoices.controller.js';

export function createInvoicesRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/invoices',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listInvoicesController,
  );
  router.post(
    '/invoices',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    createInvoiceController,
  );
  router.get(
    '/invoices/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getInvoiceController,
  );
  router.patch(
    '/invoices/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchInvoiceController,
  );
  router.post(
    '/invoices/:id/post',
    authenticate,
    requireCompany(executor),
    requirePermission('post_document'),
    postInvoiceController,
  );
  router.post(
    '/invoices/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidInvoiceController,
  );
  router.delete(
    '/invoices/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteInvoiceController,
  );
  return router;
}
