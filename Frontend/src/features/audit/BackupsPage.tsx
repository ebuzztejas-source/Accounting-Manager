import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, Database, Play } from 'lucide-react';
import { listBackups, triggerManualBackup } from '../../api/audit';
import type { BackupRun } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/dates';
import { RestoreGuideModal } from './RestoreGuideModal';

export function BackupsPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [guideOpen, setGuideOpen] = useState(false);

  const canTrigger = can('trigger_backup');

  const { data: backupData, isLoading, error, refetch } = useQuery({
    queryKey: ['backups'],
    queryFn: listBackups,
  });
  const backups = backupData?.backups ?? [];
  const stale = backupData?.stale ?? false;
  const lastSuccessAt = backupData?.lastSuccessAt ?? null;
  const staleAfterHours = backupData?.staleAfterHours ?? 26;

  const backupMutation = useMutation({
    mutationFn: triggerManualBackup,
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['backups'] });
      pushToast({
        title: 'Backup completed',
        message: `Snapshot ${created.checksum} saved (${created.sizeMb}).`,
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Backup failed',
        message: err instanceof Error ? err.message : 'Unable to trigger backup',
        variant: 'error',
      });
    },
  });

  const latest = backups[0];

  const columns: DataTableColumn<BackupRun>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      sortValue: (b) => b.timestamp,
      render: (b) => <span className="tabular-nums text-xs text-[#0F172A]">{formatDateTime(b.timestamp)}</span>,
    },
    {
      key: 'type',
      header: 'Type',
      render: (b) => <span className="capitalize text-xs font-medium text-[#0F2A43]">{b.type}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (b) => b.status,
      render: (b) => <StatusChip status={b.status} />,
    },
    {
      key: 'sizeMb',
      header: 'Size',
      align: 'right',
      render: (b) => <span className="tabular-nums text-sm">{b.sizeMb}</span>,
    },
    {
      key: 'durationSec',
      header: 'Duration',
      align: 'right',
      render: (b) => <span className="tabular-nums text-xs text-[#64748B]">{b.durationSec}s</span>,
    },
    {
      key: 'checksum',
      header: 'Checksum',
      render: (b) => <span className="font-mono text-xs text-[#64748B]">{b.checksum}</span>,
    },
    {
      key: 'notes',
      header: 'Notes',
      render: (b) => <span className="text-xs text-[#0F172A]">{b.notes}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Backups & Recovery"
        subtitle="On-demand snapshots of accounting ledgers, payroll runs, and EFD receipt attachments"
        secondaryActions={
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            <BookOpen className="w-4 h-4 text-[#64748B]" />
            <span>Restore Guide</span>
          </button>
        }
        primaryAction={
          canTrigger ? (
            <button
              type="button"
              disabled={backupMutation.isPending}
              onClick={() => backupMutation.mutate()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              <Play className="w-4 h-4" />
              <span>{backupMutation.isPending ? 'Running Backup...' : 'Trigger Manual Backup'}</span>
            </button>
          ) : undefined
        }
      />

      {stale && (
        <div className="card-surface p-4 mb-5 flex items-center gap-3 border border-red-300 bg-red-50">
          <AlertTriangle className="w-5 h-5 text-[#B91C1C] shrink-0" />
          <div>
            <div className="text-sm font-semibold text-[#B91C1C]">Backup is stale</div>
            <div className="text-xs text-[#7F1D1D] mt-0.5">
              {lastSuccessAt
                ? `Last successful backup was ${formatDateTime(lastSuccessAt)} — older than ${staleAfterHours} hours. Run a manual backup now.`
                : 'No successful backup on record. Run a manual backup now.'}
            </div>
          </div>
        </div>
      )}

      {latest && (
        <div className="card-surface p-4 mb-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#0F172A]">Last Backup Health</span>
                <StatusChip status={latest.status} />
              </div>
              <div className="text-xs text-[#64748B] mt-0.5 tabular-nums">
                Completed {formatDateTime(latest.timestamp)} · {latest.sizeMb} · {latest.checksum}
              </div>
            </div>
          </div>
          <div className="text-xs text-[#64748B]">
            Backups run manually only — use <span className="font-medium text-[#0F172A]">Trigger Manual Backup</span> to create a snapshot
          </div>
        </div>
      )}

      <DataTable
        rows={backups}
        columns={columns}
        getRowKey={(b) => b.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
      />

      <RestoreGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
