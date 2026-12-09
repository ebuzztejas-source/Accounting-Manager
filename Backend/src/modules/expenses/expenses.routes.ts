import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createExpenseController,
  deleteExpenseController,
  getExpenseController,
  listExpensesController,
  patchExpenseController,
  postExpenseController,
  voidExpenseController,
} from './expenses.controller.js';

export function createExpensesRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/expenses',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listExpensesController,
  );
  router.post(
    '/expenses',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    createExpenseController,
  );
  router.get(
    '/expenses/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getExpenseController,
  );
  router.patch(
    '/expenses/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchExpenseController,
  );
  router.post(
    '/expenses/:id/post',
    authenticate,
    requireCompany(executor),
    requirePermission('post_document'),
    postExpenseController,
  );
  router.post(
    '/expenses/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidExpenseController,
  );
  router.delete(
    '/expenses/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteExpenseController,
  );
  return router;
}
