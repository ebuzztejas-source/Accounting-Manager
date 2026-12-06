import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import {
  assertBackupReportToken,
  backupReport,
  getEntityHistory,
  listAuditLogs,
  listBackups,
  parseAuditQuery,
  runBackup,
} from './audit.service.js';
import { parseLimit } from '../../pagination.js';

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const listAuditLogsController = asyncHandler(async (req, res) => {
  const { filters, limit, cursor } = parseAuditQuery(req.query as Record<string, unknown>);
  const result = await listAuditLogs(companyId(req), filters, limit, cursor);
  res.json({
    data: result.entries,
    meta: { nextCursor: result.nextCursor },
  });
});

export const entityHistoryController = asyncHandler(async (req, res) => {
  const history = await getEntityHistory(
    companyId(req),
    String(req.params.entityType ?? ''),
    String(req.params.entityId ?? ''),
  );
  res.json({ data: history, meta: {} });
});

export const listBackupsController = asyncHandler(async (req, res) => {
  const limit = parseLimit(req.query.limit);
  const result = await listBackups(companyId(req), limit, req.query.cursor);
  res.json({
    data: result.backups,
    meta: {
      nextCursor: result.nextCursor,
      lastSuccessAt: result.lastSuccessAt,
      stale: result.stale,
      staleAfterHours: 26,
    },
  });
});

export const runBackupController = asyncHandler(async (req, res) => {
  const body: unknown = req.body;
  let notes: string | null = null;
  if (body !== undefined && body !== null) {
    if (typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
        layer: 'route/validation',
      });
    }
    const raw = (body as Record<string, unknown>).notes;
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'string' || raw.length > 500) {
        throw new AppError('VALIDATION_ERROR', 'notes must be a string up to 500 chars.', {
          layer: 'route/validation',
        });
      }
      notes = raw.trim() || null;
    }
  }
  const run = await runBackup(companyId(req), 'manual', notes);
  res.status(201).json({ data: run, meta: {} });
});

export const backupReportController = asyncHandler(async (req, res) => {
  const token =
    req.header('X-Backup-Token') ??
    (typeof req.query.token === 'string' ? req.query.token : null);
  assertBackupReportToken(token);
  const report = await backupReport();
  res.json({ data: report, meta: {} });
});
