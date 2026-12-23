import { apiRequest } from './client';
import { assertPermission, mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { BackupRun } from './types';

// ---------------------------------------------------------------------------
// Backups
// GET /backups?limit&cursor → data + meta{nextCursor,lastSuccessAt,stale}
// POST /backups/run {notes?}
// ---------------------------------------------------------------------------

export interface BackupListResult {
  backups: BackupRun[];
  stale: boolean;
  lastSuccessAt: string | null;
  staleAfterHours: number;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toBackupRun(v: Record<string, unknown>): BackupRun {
  const status = String(v.status ?? 'success');
  const sizeBytes = v.sizeBytes === null || v.sizeBytes === undefined ? null : Number(v.sizeBytes);
  return {
    id: String(v.id ?? ''),
    timestamp: String(v.startedAt ?? v.finishedAt ?? ''),
    type: String(v.kind ?? 'scheduled') === 'manual' ? 'manual' : 'automated',
    status: (status === 'success' ? 'ok' : status === 'failed' ? 'failing' : 'running') as BackupRun['status'],
    sizeMb:
      sizeBytes !== null && Number.isFinite(sizeBytes)
        ? formatByteSize(sizeBytes)
        : v.sizeMb === null || v.sizeMb === undefined
          ? '—'
          : String(v.sizeMb),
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
        sizeMb: '143.2 MB',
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
