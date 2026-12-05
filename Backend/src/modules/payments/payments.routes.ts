import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createPaymentController,
  listPaymentsController,
  voidPaymentController,
} from './payments.controller.js';

export function createPaymentsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/payments',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listPaymentsController,
  );
  router.post(
    '/payments',
    authenticate,
    requireCompany(executor),
    requirePermission('post_document'),
    createPaymentController,
  );
  router.post(
    '/payments/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidPaymentController,
  );
  return router;
}
