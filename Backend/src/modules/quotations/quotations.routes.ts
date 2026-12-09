import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  acceptQuotationController,
  convertQuotationController,
  createQuotationController,
  deleteQuotationController,
  getQuotationController,
  listQuotationsController,
  patchQuotationController,
  rejectQuotationController,
  sendQuotationController,
} from './quotations.controller.js';

export function createQuotationsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/quotations',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listQuotationsController,
  );
  router.post(
    '/quotations',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    createQuotationController,
  );
  router.get(
    '/quotations/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getQuotationController,
  );
  router.patch(
    '/quotations/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchQuotationController,
  );
  for (const [path, controller, permission] of [
    ['send', sendQuotationController, 'post_document'],
    ['accept', acceptQuotationController, 'post_document'],
    ['reject', rejectQuotationController, 'post_document'],
    ['void', rejectQuotationController, 'void_document'],
    ['convert', convertQuotationController, 'post_document'],
  ] as const) {
    router.post(
      `/quotations/:id/${path}`,
      authenticate,
      requireCompany(executor),
      requirePermission(permission),
      controller,
    );
  }
  router.delete(
    '/quotations/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteQuotationController,
  );
  return router;
}
