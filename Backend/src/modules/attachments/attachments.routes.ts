import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import { singleFile } from '../../lib/multipart.js';
import type { Queryable } from '../../db.js';
import { RECEIPT_MAX_BYTES } from './attachments.service.js';
import {
  attachmentUrlController,
  confirmAttachmentController,
  deleteAttachmentController,
  listAttachmentsController,
  presignAttachmentController,
  searchReceiptsController,
  uploadAttachmentController,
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
  router.post(
    '/attachments/upload',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    singleFile('file', RECEIPT_MAX_BYTES),
    uploadAttachmentController,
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
