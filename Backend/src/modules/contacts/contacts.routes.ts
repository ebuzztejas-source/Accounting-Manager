import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  contactSummaryController,
  createContactController,
  deactivateContactController,
  getContactController,
  listContactsController,
  patchContactController,
} from './contacts.controller.js';

export function createContactsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/contacts',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listContactsController,
  );
  router.post(
    '/contacts',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    createContactController,
  );
  router.get(
    '/contacts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getContactController,
  );
  router.patch(
    '/contacts/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchContactController,
  );
  router.post(
    '/contacts/:id/deactivate',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deactivateContactController,
  );
  router.get(
    '/contacts/:id/summary',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    contactSummaryController,
  );
  return router;
}
