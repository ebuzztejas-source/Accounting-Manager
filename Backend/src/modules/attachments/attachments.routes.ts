import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  attachmentUrlController,
  confirmAttachmentController,
  deleteAttachmentController,
  listAttachmentsController,
  presignAttachmentController,
  searchReceiptsController,
} from './attachments.controller.js';

export function createAttachmentsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.post(
    '/attachments/presign',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    presignAttachmentController,
  );
  router.post(
    '/attachments/confirm',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    confirmAttachmentController,
  );
  router.get(
    '/attachments',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listAttachmentsController,
  );
  router.get(
    '/receipts',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    searchReceiptsController,
  );
  router.get(
    '/attachments/:id/url',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    attachmentUrlController,
  );
  router.delete(
    '/attachments/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteAttachmentController,
  );
  return router;
}
