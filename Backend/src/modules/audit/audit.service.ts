import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../errors.js';
import { env } from '../../config/env.js';
import { query } from '../../db.js';
import { getStorage } from '../../lib/storage.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';


// Tables covered by the audit_row() trigger in 001_schema.sql, plus the
// entity_type aliases used by hand-written audit rows ('user', 'attachment').
export const AUDIT_ENTITY_TYPES = [
  'companies',
  'company_users',
  'contacts',
  'projects',
  'sites',
  'accounts',
  'tax_rates',
  'journal_entries',
  'quotations',
  'invoices',
  'bills',
  'payments',
  'expenses',
  'cash_vouchers',
  'attachments',
  'bank_accounts',
  'bank_transfers',
  'bank_reconciliations',
  'employees',
  'employee_pay_items',
  'salary_advances',
  'payroll_runs',
  'statutory_rates',
  'user',
  'attachment',
] as const;

const auditEntityTypeSet = new Set<string>(AUDIT_ENTITY_TYPES);

// entity_type -> table used to verify a record belongs to the company.
const ENTITY_TABLES: Record<string, { table: string; companyColumn: string | null }> = {
  companies: { table: 'companies', companyColumn: 'id' },
  company_users: { table: 'company_users', companyColumn: 'company_id' },
  contacts: { table: 'contacts', companyColumn: 'company_id' },
  projects: { table: 'projects', companyColumn: 'company_id' },
  sites: { table: 'sites', companyColumn: 'company_id' },
  accounts: { table: 'accounts', companyColumn: 'company_id' },
  tax_rates: { table: 'tax_rates', companyColumn: 'company_id' },
  journal_entries: { table: 'journal_entries', companyColumn: 'company_id' },
  quotations: { table: 'quotations', companyColumn: 'company_id' },
  invoices: { table: 'invoices', companyColumn: 'company_id' },
  bills: { table: 'bills', companyColumn: 'company_id' },
  payments: { table: 'payments', companyColumn: 'company_id' },
  expenses: { table: 'expenses', companyColumn: 'company_id' },
  cash_vouchers: { table: 'cash_vouchers', companyColumn: 'company_id' },
  attachments: { table: 'attachments', companyColumn: 'company_id' },
  bank_accounts: { table: 'bank_accounts', companyColumn: 'company_id' },
  bank_transfers: { table: 'bank_transfers', companyColumn: 'company_id' },
  bank_reconciliations: { table: 'bank_reconciliations', companyColumn: 'company_id' },
  employees: { table: 'employees', companyColumn: 'company_id' },
  employee_pay_items: { table: 'employee_pay_items', companyColumn: 'company_id' },
  salary_advances: { table: 'salary_advances', companyColumn: 'company_id' },
  payroll_runs: { table: 'payroll_runs', companyColumn: 'company_id' },
  statutory_rates: { table: 'statutory_rates', companyColumn: 'company_id' },
  user: { table: 'company_users', companyColumn: 'company_id' },
  attachment: { table: 'attachments', companyColumn: 'company_id' },
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a valid id.`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function optionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be an ISO date (YYYY-MM-DD).`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function optionalText(value: unknown, field: string, max = 200): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a string.`, {
      layer: 'route/validation',
    });
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${field} is too long.`, { layer: 'route/validation' });
  }
  return trimmed || null;
}

export interface AuditFilters {
  userId?: string | undefined;
  user?: string | undefined;
  entityType?: string | undefined;
  action?: string | undefined;
  entityId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export function parseAuditQuery(input: Record<string, unknown>) {
  const filters: AuditFilters = {};
  if (input.userId !== undefined && input.userId !== '') {
    filters.userId = requireUuid(input.userId, 'userId');
  }
  if (input.user !== undefined && input.user !== '') {
    filters.user = optionalText(input.user, 'user', 200) ?? undefined;
  }
  if (input.entityType !== undefined && input.entityType !== '') {
    if (typeof input.entityType !== 'string' || !auditEntityTypeSet.has(input.entityType)) {
      throw new AppError('VALIDATION_ERROR', 'entityType is not a supported audit entity type.', {
        layer: 'route/validation',
      });
    }
    filters.entityType = input.entityType;
  }
  if (input.action !== undefined && input.action !== '') {
    filters.action = optionalText(input.action, 'action', 100) ?? undefined;
  }
  if (input.entityId !== undefined && input.entityId !== '') {
    filters.entityId = requireUuid(input.entityId, 'entityId');
  }
  if (input.from !== undefined && input.from !== '') {
    filters.from = optionalDate(input.from, 'from') ?? undefined;
  }
  if (input.to !== undefined && input.to !== '') {
    filters.to = optionalDate(input.to, 'to') ?? undefined;
  }
  return { filters, limit: parseLimit(input.limit), cursor: input.cursor };
}

export interface AuditChange {
  field: string;
  before: string | null;
  after: string | null;
}

export interface AuditEntryView {
  id: string;
  companyId: string | null;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  recordLabel: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  changes: AuditChange[];
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

interface AuditRow {
  id: string;
  companyId: string | null;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

const auditColumns = `a.id::text AS id, a.company_id AS "companyId", a.user_id AS "userId",
  u.full_name AS "userName", u.email AS "userEmail", a.action,
  a.entity_type AS "entityType", a.entity_id AS "entityId",
  a.old_values AS "oldValues", a.new_values AS "newValues",
  a.ip::text AS ip, a.user_agent AS "userAgent", a.request_id AS "requestId",
  a.created_at::text AS "createdAt"`;

function scalarText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function diffValues(
  oldValues: Record<string, unknown> | null,
  newValues: Record<string, unknown> | null,
): AuditChange[] {
  const before = oldValues ?? {};
  const after = newValues ?? {};
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changes: AuditChange[] = [];
  for (const field of fields) {
    const b = scalarText(before[field]);
    const a = scalarText(after[field]);
    if (b === a) continue;
    changes.push({ field, before: b, after: a });
  }
  return changes;
}

function recordLabel(entityType: string, entityId: string | null, values: Record<string, unknown> | null): string | null {
  if (!entityId) return null;
  const candidate =
    values?.number ?? values?.name ?? values?.full_name ?? values?.fullName ?? values?.voucher_no;
  if (typeof candidate === 'string' && candidate) return candidate;
  return `${entityType}:${entityId.slice(0, 8)}`;
}

function toView(row: AuditRow): AuditEntryView {
  const labelSource = row.newValues ?? row.oldValues;
  return {
    id: row.id,
    companyId: row.companyId,
    userId: row.userId,
    userName: row.userName,
    userEmail: row.userEmail,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    recordLabel: recordLabel(row.entityType, row.entityId, labelSource),
    oldValues: row.oldValues,
    newValues: row.newValues,
    changes: diffValues(row.oldValues, row.newValues),
    ip: row.ip,
    userAgent: row.userAgent,
    requestId: row.requestId,
    createdAt: row.createdAt,
  };
}

export async function listAuditLogs(
  companyId: string,
  filters: AuditFilters,
  limit: number,
  cursorInput: unknown,
): Promise<{ entries: AuditEntryView[]; nextCursor: string | null }> {
  const conditions = ['a.company_id = $1'];
  const values: unknown[] = [companyId];
  const bind = (value: unknown) => `$${values.push(value)}`;

  if (filters.userId) conditions.push(`a.user_id = ${bind(filters.userId)}::uuid`);
  if (filters.user) {
    conditions.push(
      `(u.full_name ILIKE ${bind(`%${filters.user}%`)} OR u.email ILIKE ${bind(`%${filters.user}%`)})`,
    );
  }
  if (filters.entityType) conditions.push(`a.entity_type = ${bind(filters.entityType)}`);
  if (filters.action) conditions.push(`a.action = ${bind(filters.action)}`);
  if (filters.entityId) conditions.push(`a.entity_id = ${bind(filters.entityId)}::uuid`);
  if (filters.from) conditions.push(`a.created_at >= ${bind(filters.from)}::date`);
  if (filters.to) conditions.push(`a.created_at < (${bind(filters.to)}::date + interval '1 day')`);
  if (typeof cursorInput === 'string' && cursorInput) {
    const cursor = decodeCursor(cursorInput);
    conditions.push(`(a.created_at, a.id) < (${bind(cursor.createdAt)}::timestamptz, ${bind(cursor.id)}::bigint)`);
  }
  values.push(limit + 1);
  const result = await query<AuditRow>(
    `SELECT ${auditColumns}
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const hasMore = result.rows.length > limit;
  const entries = result.rows.slice(0, limit).map(toView);
  const last = result.rows[limit - 1];
  return {
    entries,
    nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
  };
}

export async function getEntityHistory(
  companyId: string,
  entityType: string,
  entityId: string,
): Promise<{ entityType: string; entityId: string; entries: AuditEntryView[] }> {
  if (!auditEntityTypeSet.has(entityType)) {
    throw new AppError('VALIDATION_ERROR', 'entityType is not a supported audit entity type.', {
      layer: 'route/validation',
    });
  }
  requireUuid(entityId, 'entityId');
  const mapping = ENTITY_TABLES[entityType];
  if (!mapping) {
    throw new AppError('VALIDATION_ERROR', 'entityType is not supported for history.', {
      layer: 'route/validation',
    });
  }
  const exists =
    mapping.companyColumn === 'id'
      ? await query<{ id: string }>(
          `SELECT id FROM ${mapping.table} WHERE id = $1`,
          [entityId],
        )
      : await query<{ id: string }>(
          `SELECT id FROM ${mapping.table}
            WHERE ${mapping.companyColumn} = $1 AND id = $2`,
          [companyId, entityId],
        );
  if (!exists.rows[0]) {
    throw new AppError('NOT_FOUND', 'The requested record was not found.', {
      layer: 'repository/SQL',
    });
  }
  const result = await query<AuditRow>(
    `SELECT ${auditColumns}
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
      WHERE a.company_id = $1 AND a.entity_type = $2 AND a.entity_id = $3
      ORDER BY a.created_at ASC, a.id ASC
      LIMIT 500`,
    [companyId, entityType, entityId],
  );
  return {
    entityType,
    entityId,
    entries: result.rows.map(toView),
  };
}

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
  'audit_logs',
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
