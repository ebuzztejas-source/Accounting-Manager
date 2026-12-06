import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  contactSummary,
  createContact,
  deactivateContact,
  getContact,
  listContacts,
  parseContactQuery,
  patchContact,
} from './contacts.service.js';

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

export const listContactsController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseContactQuery(req.query as Record<string, unknown>);
  const result = await listContacts(companyId(req), filters, limit, req.query.cursor);
  res.json({
    data: result.contacts,
    meta: { nextCursor: result.nextCursor },
  });
});

export const createContactController = asyncHandler(async (req, res) => {
  const { contact, warnings } = await createContact(
    companyId(req),
    requestBody(req),
    metadata(req),
  );
  res.status(201).json({ data: contact, meta: { warnings } });
});

export const getContactController = asyncHandler(async (req, res) => {
  const contact = await getContact(companyId(req), req.params.id ?? '');
  res.json({ data: contact, meta: {} });
});

export const patchContactController = asyncHandler(async (req, res) => {
  const { contact, warnings } = await patchContact(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: contact, meta: { warnings } });
});

export const deactivateContactController = asyncHandler(async (req, res) => {
  const contact = await deactivateContact(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: contact, meta: {} });
});

export const contactSummaryController = asyncHandler(async (req, res) => {
  const summary = await contactSummary(companyId(req), req.params.id ?? '');
  res.json({ data: summary, meta: {} });
});
