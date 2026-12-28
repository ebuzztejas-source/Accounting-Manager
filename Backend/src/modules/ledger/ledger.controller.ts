import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  accountLedger,
  contactLedger,
  createJournalEntry,
  deleteJournalEntry,
  deleteOpeningBalances,
  getJournalEntry,
  listJournalEntries,
  parseJournalQuery,
  parseLedgerFilters,
  patchJournalEntry,
  postJournalEntry,
  postOpeningBalances,
  projectLedger,
  reverseJournalEntry,
  trialBalance,
} from './ledger.service.js';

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

export const createJournalEntryController = asyncHandler(async (req, res) => {
  const entry = await createJournalEntry(
    companyId(req),
    requestBody(req),
    metadata(req),
    req.header('Idempotency-Key'),
  );
  res.status(201).json({ data: entry, meta: {} });
});

export const listJournalEntriesController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseJournalQuery(req.query as Record<string, unknown>);
  const result = await listJournalEntries(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.entries, meta: { nextCursor: result.nextCursor } });
});

export const getJournalEntryController = asyncHandler(async (req, res) => {
  const entry = await getJournalEntry(companyId(req), req.params.id ?? '');
  res.json({ data: entry, meta: {} });
});

export const patchJournalEntryController = asyncHandler(async (req, res) => {
  const entry = await patchJournalEntry(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: entry, meta: {} });
});

export const postJournalEntryController = asyncHandler(async (req, res) => {
  const entry = await postJournalEntry(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: entry, meta: {} });
});

export const deleteJournalEntryController = asyncHandler(async (req, res) => {
  await deleteJournalEntry(companyId(req), req.params.id ?? '', metadata(req));
  res.json({ data: { deleted: true }, meta: {} });
});

export const reverseJournalEntryController = asyncHandler(async (req, res) => {
  const result = await reverseJournalEntry(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.status(201).json({ data: result, meta: {} });
});

export const postOpeningBalancesController = asyncHandler(async (req, res) => {
  const entry = await postOpeningBalances(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: entry, meta: {} });
});

export const deleteOpeningBalancesController = asyncHandler(async (req, res) => {
  const result = await deleteOpeningBalances(companyId(req), requestBody(req), metadata(req));
  res.json({ data: result, meta: {} });
});

export const accountLedgerController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseLedgerFilters(req.query as Record<string, unknown>);
  const result = await accountLedger(
    companyId(req),
    req.params.accountId ?? '',
    filters,
    limit,
    req.query.cursor,
  );
  res.json({ data: result, meta: { nextCursor: result.nextCursor } });
});

export const contactLedgerController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseLedgerFilters(req.query as Record<string, unknown>);
  const result = await contactLedger(
    companyId(req),
    req.params.contactId ?? '',
    filters,
    limit,
    req.query.cursor,
  );
  res.json({ data: result, meta: { nextCursor: result.nextCursor } });
});

export const projectLedgerController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseLedgerFilters(req.query as Record<string, unknown>);
  const result = await projectLedger(
    companyId(req),
    req.params.projectId ?? '',
    req.query.siteId,
    filters,
    limit,
    req.query.cursor,
  );
  res.json({ data: result, meta: { nextCursor: result.nextCursor } });
});

export const trialBalanceController = asyncHandler(async (req, res) => {
  const started = performance.now();
  const report = await trialBalance(
    companyId(req),
    req.query.asOf,
    req.query.projectId,
  );
  res.set('X-Report-Ms', (performance.now() - started).toFixed(1));
  res.json({ data: report, meta: {} });
});
