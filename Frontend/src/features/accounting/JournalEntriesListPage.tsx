import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listJournalEntries } from '../../api/accounting';
import type { JournalEntry } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

export function JournalEntriesListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();

  const goNew = useCallback(() => navigate('/accounting/journal/new'), [navigate]);
  useListNewShortcut(goNew, can('edit_journal'));

  const { data: rows = [], isLoading, error, refetch } = useQuery({
    queryKey: ['journals', companyId],
    queryFn: () => listJournalEntries(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const columns: DataTableColumn<JournalEntry>[] = [
    {
      key: 'number',
      header: 'Journal #',
      sortValue: (r) => r.number,
      render: (r) => <span className="font-medium text-[#1E5AA8]">{r.number}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      sortValue: (r) => r.date,
      render: (r) => <span className="tabular-nums whitespace-nowrap">{formatDate(r.date)}</span>,
    },
    {
      key: 'ref',
      header: 'Reference',
      render: (r) => <span className="font-mono text-xs text-[#64748B]">{r.reference || '—'}</span>,
    },
    {
      key: 'memo',
      header: 'Memo',
      render: (r) => <span className="truncate max-w-[260px] inline-block">{r.memo}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'total',
      header: 'Debit / Credit',
      align: 'right',
      sortValue: (r) => Number(r.totalDebit),
      render: (r) => <MoneyCell amount={r.totalDebit} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Journal Entries"
        subtitle="Manual general ledger adjustments, accruals, and retention entries"
        primaryAction={
          can('edit_journal') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Journal Entry
            </button>
          ) : undefined
        }
      />

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/accounting/journal/${r.id}`)}
        emptyTitle="No journal entries yet"
        emptyDescription="Create a balanced manual journal entry with debit and credit lines."
        emptyActionLabel={can('edit_journal') ? 'New Journal Entry' : undefined}
        onEmptyAction={can('edit_journal') ? goNew : undefined}
      />
    </div>
  );
}
