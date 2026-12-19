import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  attachmentDownloadUrl,
  confirmAttachment,
  createDocumentFolder,
  deleteAttachment,
  deleteDocumentFolder,
  listAttachments,
  listDocumentFolders,
  parseReceiptQuery,
  patchDocumentFolder,
  presignAttachment,
  searchReceipts,
  updateAttachment,
  uploadAttachmentDirect,
} from './attachments.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function metadata(req: Request): RequestMetadata & { actorUserId: string } {
  const actorUserId = req.auth?.userId;
  if (!actorUserId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const presignAttachmentController = asyncHandler(async (req, res) => {
  const result = await presignAttachment(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: result, meta: {} });
});

export const confirmAttachmentController = asyncHandler(async (req, res) => {
  const attachment = await confirmAttachment(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: attachment, meta: {} });
});

export const uploadAttachmentController = asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) {
    throw new AppError('VALIDATION_ERROR', 'A file field named "file" is required.', {
      layer: 'route/validation',
    });
  }
  const attachment = await uploadAttachmentDirect(
    companyId(req),
    {
      entityType: typeof req.body?.entityType === 'string' ? req.body.entityType : '',
      entityId: typeof req.body?.entityId === 'string' ? req.body.entityId : '',
      fileName: file.originalname || 'receipt',
      mimeType: file.mimetype || '',
      category: typeof req.body?.category === 'string' ? req.body.category : undefined,
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      folderId: typeof req.body?.folderId === 'string' ? req.body.folderId : undefined,
      docKind: typeof req.body?.docKind === 'string' ? req.body.docKind : undefined,
    },
    file.buffer,
    metadata(req),
  );
  res.status(201).json({ data: attachment, meta: {} });
});

export const listAttachmentsController = asyncHandler(async (req, res) => {
  const attachments = await listAttachments(
    companyId(req),
    req.query.entityType,
    req.query.entityId,
    req.query.folderId,
  );
  res.json({ data: attachments, meta: {} });
});

export const patchAttachmentController = asyncHandler(async (req, res) => {
  const attachment = await updateAttachment(companyId(req), req.params.id ?? '', requestBody(req));
  res.json({ data: attachment, meta: {} });
});

export const listDocumentFoldersController = asyncHandler(async (req, res) => {
  const folders = await listDocumentFolders(companyId(req));
  res.json({ data: folders, meta: {} });
});

export const createDocumentFolderController = asyncHandler(async (req, res) => {
  const folder = await createDocumentFolder(companyId(req), requestBody(req));
  res.status(201).json({ data: folder, meta: {} });
});

export const patchDocumentFolderController = asyncHandler(async (req, res) => {
  const folder = await patchDocumentFolder(companyId(req), req.params.id ?? '', requestBody(req));
  res.json({ data: folder, meta: {} });
});

export const deleteDocumentFolderController = asyncHandler(async (req, res) => {
  await deleteDocumentFolder(companyId(req), req.params.id ?? '');
  res.status(204).end();
});

export const attachmentUrlController = asyncHandler(async (req, res) => {
  const result = await attachmentDownloadUrl(companyId(req), req.params.id ?? '');
  res.json({ data: result, meta: {} });
});

export const deleteAttachmentController = asyncHandler(async (req, res) => {
  await deleteAttachment(companyId(req), req.params.id ?? '', metadata(req));
  res.status(204).end();
});

export const searchReceiptsController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseReceiptQuery(req.query as Record<string, unknown>);
  const cursor = req.query.cursor;
  const result = await searchReceipts(companyId(req), filters, limit, cursor);
  res.json({
    data: result.receipts,
    meta: { nextCursor: result.nextCursor },
  });
});
