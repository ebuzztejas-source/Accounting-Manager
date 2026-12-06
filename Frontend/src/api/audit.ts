import { apiRequest, isModuleMocked } from './client';
import { assertPermission, mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { ApiResponse, AuditLogEntry, BackupRun } from './types';

export interface AuditFilter {
  companyId: string;
  user?: string;
  recordType?: string;
  action?: string;
  date?: string;
  /** Page size for the real endpoint (default 100). */
  limit?: number;
  /** Cap on keyset pages followed (default 50). Use 1 for "latest N" widgets. */
  maxPages?: number;
}

// ---------------------------------------------------------------------------
// Real backend mapping
// GET /audit?user&entityType&action&entityId&from&to&limit&cursor
// GET /audit/history/:entityType/:entityId
// GET /backups?limit&cursor → data + meta{nextCursor,lastSuccessAt,stale}
// POST /backups/run {notes?}
// ---------------------------------------------------------------------------

const ENTITY_TYPE_BY_LABEL: Record<string, string> = {
  Invoice: 'invoices',
  Bill: 'bills',
  Expense: 'expenses',
  CashVoucher: 'cash_vouchers',
  JournalEntry: 'journal_entries',
  PayrollRun: 'payroll_runs',
  Reconciliation: 'bank_reconciliations',
  Project: 'projects',
  Company: 'companies',
  Contact: 'contacts',
  Payment: 'payments',
  Quotation: 'quotations',
  Employee: 'employees',
  BankAccount: 'bank_accounts',
};

const LABEL_BY_ENTITY_TYPE: Record<string, string> = Object.fromEntries(
  Object.entries(ENTITY_TYPE_BY_LABEL).map(([label, type]) => [type, label]),
);

/** Map a frontend recordType label back to the backend entity_type. */
export function auditEntityTypeFor(recordType: string): string {
  return ENTITY_TYPE_BY_LABEL[recordType] ?? recordType;
}

function toAuditEntry(v: Record<string, unknown>): AuditLogEntry {
  const entityType = String(v.entityType ?? '');
  const recordLabel = v.recordLabel === null || v.recordLabel === undefined
    ? `${entityType}:${String(v.entityId ?? '').slice(0, 8)}`
    : String(v.recordLabel);
  const action = String(v.action ?? 'update');
  const changes = ((v.changes as Array<Record<string, unknown>> | undefined) ?? []).map((c) => ({
    field: String(c.field ?? ''),
    before: c.before === null || c.before === undefined ? '—' : String(c.before),
    after: c.after === null || c.after === undefined ? '—' : String(c.after),
  }));
  return {
    id: String(v.id ?? ''),
    companyId: String(v.companyId ?? ''),
    timestamp: String(v.createdAt ?? ''),
    userId: String(v.userId ?? ''),
    userName: String(v.userName ?? v.userEmail ?? 'System'),
    recordType: LABEL_BY_ENTITY_TYPE[entityType] ?? entityType,
    recordId: String(v.entityId ?? ''),
    recordLabel,
    action: action as AuditLogEntry['action'],
    summary: `${action.replace(/_/g, ' ')} ${LABEL_BY_ENTITY_TYPE[entityType]?.toLowerCase() ?? entityType.replace(/_/g, ' ')} ${recordLabel}`.trim(),
    changes,
  };
}

export async function listAuditLogs(filter: AuditFilter): Promise<AuditLogEntry[]> {
  const entityType = filter.recordType && filter.recordType !== 'all'
    ? ENTITY_TYPE_BY_LABEL[filter.recordType] ?? filter.recordType
    : undefined;
  const params = new URLSearchParams({ limit: String(filter.limit ?? 100) });
  if (filter.user) params.set('user', filter.user);
  if (entityType) params.set('entityType', entityType);
  if (filter.action && filter.action !== 'all') params.set('action', filter.action);
  if (filter.date) {
    params.set('from', filter.date);
    params.set('to', filter.date);
  }

  const realPath = !isModuleMocked('audit');
  if (realPath) {
    // Follow keyset pagination so the whole filtered trail is loaded once.
    const all: AuditLogEntry[] = [];
    let cursor: string | null = null;
    let pages = 0;
    const maxPages = filter.maxPages ?? 50;
    do {
      pages += 1;
      const qs: string = cursor ? `${params.toString()}&cursor=${encodeURIComponent(cursor)}` : params.toString();
      const res: ApiResponse<AuditLogEntry[]> = await apiRequest<AuditLogEntry[]>({
        method: 'GET',
        url: `/api/v1/audit?${qs}`,
      });
      const raw = res.data as unknown as Array<Record<string, unknown>>;
      all.push(...raw.map(toAuditEntry));
      cursor = (res.meta?.nextCursor as string | null) ?? null;
    } while (cursor && pages < maxPages);
    return all;
  }

  const res = await apiRequest<AuditLogEntry[]>({
    method: 'GET',
    url: `/api/v1/audit?companyId=${filter.companyId}`,
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.auditLogs.filter((a) => a.companyId === filter.companyId);
      if (filter.user) list = list.filter((a) => a.userName.toLowerCase().includes(filter.user!.toLowerCase()));
      if (filter.recordType && filter.recordType !== 'all') list = list.filter((a) => a.recordType === filter.recordType);
      if (filter.action && filter.action !== 'all') list = list.filter((a) => a.action === filter.action);
      if (filter.date) list = list.filter((a) => a.timestamp.startsWith(filter.date!));
      return { data: list };
    },
  });
  return res.data;
}

/** Entity history for the diff drawer — GET /audit/history/:entityType/:entityId */
export async function getEntityHistory(entityType: string, entityId: string): Promise<AuditLogEntry[]> {
  const res = await apiRequest<{ entries?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | AuditLogEntry[]>({
    method: 'GET',
    url: `/api/v1/audit/history/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
  });
  const data = res.data as { entries?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  const entries = Array.isArray(data) ? data : (data.entries ?? []);
  return entries.map(toAuditEntry);
}

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

export interface BackupListResult {
  backups: BackupRun[];
  stale: boolean;
  lastSuccessAt: string | null;
  staleAfterHours: number;
}

function toBackupRun(v: Record<string, unknown>): BackupRun {
  const status = String(v.status ?? 'success');
  return {
    id: String(v.id ?? ''),
    timestamp: String(v.startedAt ?? v.finishedAt ?? ''),
    type: String(v.kind ?? 'scheduled') === 'manual' ? 'manual' : 'automated',
    status: (status === 'success' ? 'ok' : status === 'failed' ? 'failing' : 'running') as BackupRun['status'],
    sizeMb: v.sizeMb === null || v.sizeMb === undefined ? '—' : String(v.sizeMb),
    durationSec: v.durationSec === null || v.durationSec === undefined ? 0 : Number(v.durationSec),
    checksum: String(v.checksum ?? '—'),
    notes: String(v.notes ?? v.error ?? ''),
    error: v.error === null || v.error === undefined ? undefined : String(v.error),
    fileKey: v.fileKey === null || v.fileKey === undefined ? undefined : String(v.fileKey),
  } as BackupRun;
}

export async function listBackups(): Promise<BackupListResult> {
  const res = await apiRequest<BackupRun[]>({
    method: 'GET',
    url: '/api/v1/backups?limit=50',
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.backups };
    },
    mapResponse: (data) => {
      // Real path: data = BackupRunView[]; meta carries stale flags.
      return (data as Array<Record<string, unknown>>).map(toBackupRun) as unknown as BackupRun[];
    },
  });
  return {
    backups: res.data,
    stale: Boolean((res.meta as Record<string, unknown> | undefined)?.stale),
    lastSuccessAt: ((res.meta as Record<string, unknown> | undefined)?.lastSuccessAt as string | null) ?? null,
    staleAfterHours: Number((res.meta as Record<string, unknown> | undefined)?.staleAfterHours ?? 26),
  };
}

export async function triggerManualBackup(notes?: string): Promise<BackupRun> {
  const res = await apiRequest<BackupRun | Record<string, unknown>>({
    method: 'POST',
    url: '/api/v1/backups/run',
    body: notes ? { notes } : {},
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'trigger_backup', requestId);
      const created: BackupRun = {
        id: `bkp-${Date.now()}`,
        timestamp: new Date().toISOString(),
        type: 'manual',
        status: 'ok',
        sizeMb: '143.2',
        durationSec: 19,
        checksum: `sha256:${Math.random().toString(16).slice(2, 10)}f4e1`,
        notes: notes ?? 'Manual pre-audit snapshot completed',
      };
      mockDb.backups.unshift(created);
      return { data: created };
    },
    mapResponse: (data) => toBackupRun(data as Record<string, unknown>) as unknown as BackupRun,
  });
  return res.data as BackupRun;
}
