import { apiRequest } from './client';
import { assertPermission, mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { AuditLogEntry, BackupRun } from './types';

export interface AuditFilter {
  companyId: string;
  user?: string;
  recordType?: string;
  action?: string;
  date?: string;
}

export async function listAuditLogs(filter: AuditFilter): Promise<AuditLogEntry[]> {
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

export async function listBackups(): Promise<BackupRun[]> {
  const res = await apiRequest<BackupRun[]>({
    method: 'GET',
    url: '/api/v1/backups',
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.backups };
    },
  });
  return res.data;
}

export async function triggerManualBackup(): Promise<BackupRun> {
  const res = await apiRequest<BackupRun>({
    method: 'POST',
    url: '/api/v1/backups/run',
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
        notes: 'Manual pre-audit snapshot completed',
      };
      mockDb.backups.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}
