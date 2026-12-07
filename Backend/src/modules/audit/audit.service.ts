import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../errors.js';
import { env } from '../../config/env.js';
import { query } from '../../db.js';
import { getStorage } from '../../lib/storage.js';
import { decodeCursor, encodeCursor } from '../../pagination.js';

// ---------------- Backups ----------------

export const BACKUP_STALE_HOURS = 26;

// Company-scoped tables dumped into each snapshot. 'companies' is keyed by id.
const BACKUP_TABLES = [
  'company_users',
  'contacts',
  'projects',
  'sites',
  'accounts',
  'tax_rates',
  'settings',
  'document_sequences',
  'journal_entries',
  'journal_lines',
  'quotations',
  'quotation_items',
  'invoices',
  'invoice_items',
  'bills',
  'bill_items',
  'payments',
  'payment_allocations',
  'expenses',
  'cash_vouchers',
  'attachments',
  'bank_accounts',
  'bank_transfers',
  'bank_statements',
  'bank_statement_lines',
  'bank_reconciliations',
  'bank_reconciliation_items',
  'employees',
  'employee_pay_items',
  'salary_advances',
  'payroll_runs',
  'payroll_items',
  'payroll_advance_recoveries',
  'statutory_rates',
] as const;

export interface BackupRunView {
  id: string;
  companyId: string | null;
  kind: 'scheduled' | 'manual';
  status: 'running' | 'success' | 'failed';
  fileKey: string | null;
  sizeBytes: string | null;
  sizeMb: string | null;
  checksum: string | null;
  notes: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationSec: number | null;
}

interface BackupRow {
  id: string;
  companyId: string | null;
  kind: 'scheduled' | 'manual';
  status: 'running' | 'success' | 'failed';
  fileKey: string | null;
  sizeBytes: string | null;
  checksum: string | null;
  notes: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const backupColumns = `id, company_id AS "companyId", kind, status,
  file_key AS "fileKey", size_bytes::text AS "sizeBytes", checksum, notes, error,
  started_at::text AS "startedAt", finished_at::text AS "finishedAt"`;

function toBackupView(row: BackupRow): BackupRunView {
  const sizeBytes = row.sizeBytes === null ? null : Number(row.sizeBytes);
  const started = new Date(row.startedAt).getTime();
  const finished = row.finishedAt ? new Date(row.finishedAt).getTime() : null;
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind,
    status: row.status,
    fileKey: row.fileKey,
    sizeBytes: row.sizeBytes,
    sizeMb: sizeBytes === null ? null : (sizeBytes / (1024 * 1024)).toFixed(1),
    checksum: row.checksum,
    notes: row.notes,
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationSec: finished === null ? null : Math.max(0, Math.round((finished - started) / 1000)),
  };
}

export async function listBackups(
  companyId: string,
  limit: number,
  cursorInput: unknown,
): Promise<{ backups: BackupRunView[]; nextCursor: string | null; lastSuccessAt: string | null; stale: boolean }> {
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (typeof cursorInput === 'string' && cursorInput) {
    const cursor = decodeCursor(cursorInput);
    conditions.push(`(started_at, id) < ($2::timestamptz, $3::uuid)`);
    values.push(cursor.createdAt, cursor.id);
  }
  values.push(limit + 1);
  const result = await query<BackupRow>(
    `SELECT ${backupColumns} FROM backup_runs
      WHERE ${conditions.join(' AND ')}
      ORDER BY started_at DESC, id DESC
      LIMIT $${values.length}`,
    values,
  );
  const hasMore = result.rows.length > limit;
  const pageRows = result.rows.slice(0, limit);
  const backups = pageRows.map(toBackupView);
  const lastRow = pageRows.at(-1);
  const success = await query<{ lastSuccessAt: string | null }>(
    `SELECT max(finished_at)::text AS "lastSuccessAt" FROM backup_runs
      WHERE company_id = $1 AND status = 'success'`,
    [companyId],
  );
  const lastSuccessAt = success.rows[0]?.lastSuccessAt ?? null;
  const stale =
    !lastSuccessAt ||
    Date.now() - new Date(lastSuccessAt).getTime() > BACKUP_STALE_HOURS * 3600_000;
  return {
    backups,
    nextCursor: hasMore && lastRow ? encodeCursor({ createdAt: lastRow.startedAt, id: lastRow.id }) : null,
    lastSuccessAt,
    stale,
  };
}

async function collectBackupSnapshot(companyId: string): Promise<Record<string, unknown[]>> {
  const snapshot: Record<string, unknown[]> = {};
  const company = await query<{ row: unknown }>(
    `SELECT to_jsonb(c) AS row FROM companies c WHERE c.id = $1`,
    [companyId],
  );
  snapshot.companies = company.rows.map((r) => r.row);
  for (const table of BACKUP_TABLES) {
    const rows = await query<{ row: unknown }>(
      `SELECT to_jsonb(t) AS row FROM ${table} t WHERE t.company_id = $1`,
      [companyId],
    );
    snapshot[table] = rows.rows.map((r) => r.row);
  }
  return snapshot;
}

export async function runBackup(
  companyId: string,
  kind: 'scheduled' | 'manual',
  notes: string | null,
): Promise<BackupRunView> {
  const inserted = await query<BackupRow>(
    `INSERT INTO backup_runs (company_id, kind, status, notes)
     VALUES ($1, $2, 'running', $3)
     RETURNING ${backupColumns}`,
    [companyId, kind, notes],
  );
  const run = inserted.rows[0];
  if (!run) {
    throw new AppError('INTERNAL', 'The backup run could not be started.', {
      layer: 'repository/SQL',
    });
  }
  try {
    const snapshot = await collectBackupSnapshot(companyId);
    const body = Buffer.from(
      JSON.stringify({
        companyId,
        generatedAt: new Date().toISOString(),
        kind,
        snapshot,
      }),
      'utf8',
    );
    const checksum = `sha256:${createHash('sha256').update(body).digest('hex')}`;
    const fileKey = `backups/${companyId}/${run.id}.json`;
    await getStorage().put(fileKey, body, 'application/json');
    const finished = await query<BackupRow>(
      `UPDATE backup_runs
          SET status = 'success', finished_at = now(), file_key = $2,
              size_bytes = $3, checksum = $4, error = NULL
        WHERE id = $1
        RETURNING ${backupColumns}`,
      [run.id, fileKey, body.length, checksum],
    );
    return toBackupView(finished.rows[0] ?? run);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failed = await query<BackupRow>(
      `UPDATE backup_runs
          SET status = 'failed', finished_at = now(), error = $2
        WHERE id = $1
        RETURNING ${backupColumns}`,
      [run.id, message.slice(0, 2000)],
    );
    return toBackupView(failed.rows[0] ?? run);
  }
}

export async function runDueBackups(): Promise<number> {
  const due = await query<{ id: string }>(
    `SELECT c.id
       FROM companies c
      WHERE c.is_active = TRUE
        AND NOT EXISTS (
          SELECT 1 FROM backup_runs b
           WHERE b.company_id = c.id AND b.status = 'success'
             AND b.finished_at > now() - interval '24 hours'
        )
      ORDER BY c.id
      LIMIT 50`,
  );
  let ran = 0;
  for (const company of due.rows) {
    const result = await runBackup(company.id, 'scheduled', 'Daily scheduled backup');
    if (result.status === 'success') ran += 1;
  }
  return ran;
}

// ---------------- Backup report (token guarded, not company scoped) ----------------

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function assertBackupReportToken(token: string | null | undefined): void {
  const expected = env.backupReportToken;
  if (!expected || !token || !tokenMatches(token, expected)) {
    throw new AppError('UNAUTHENTICATED', 'A valid backup report token is required.', {
      layer: 'auth',
    });
  }
}

export async function backupReport(): Promise<Record<string, unknown>> {
  const companies = await query<{
    companyId: string;
    lastSuccessAt: string | null;
    lastRunAt: string | null;
    lastStatus: string | null;
  }>(
    `SELECT c.id AS "companyId",
            (SELECT max(b.finished_at)::text FROM backup_runs b
              WHERE b.company_id = c.id AND b.status = 'success') AS "lastSuccessAt",
            (SELECT max(b.started_at)::text FROM backup_runs b
              WHERE b.company_id = c.id) AS "lastRunAt",
            (SELECT b.status FROM backup_runs b
              WHERE b.company_id = c.id
              ORDER BY b.started_at DESC, b.id DESC LIMIT 1) AS "lastStatus"
       FROM companies c
      WHERE c.is_active = TRUE
      ORDER BY c.id`,
  );
  const cutoff = Date.now() - BACKUP_STALE_HOURS * 3600_000;
  const rows = companies.rows.map((row) => {
    const lastSuccessAt = row.lastSuccessAt;
    const stale = !lastSuccessAt || new Date(lastSuccessAt).getTime() < cutoff;
    return { ...row, stale };
  });
  const staleCompanies = rows.filter((row) => row.stale).length;
  const lastSuccessAt = rows
    .map((row) => row.lastSuccessAt)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1) ?? null;
  return {
    generatedAt: new Date().toISOString(),
    staleAfterHours: BACKUP_STALE_HOURS,
    stale: staleCompanies > 0,
    staleCompanies,
    companyCount: rows.length,
    lastSuccessAt,
    companies: rows,
  };
}
