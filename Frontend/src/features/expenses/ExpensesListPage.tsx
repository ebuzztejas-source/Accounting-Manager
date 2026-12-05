import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listExpenses } from '../../api/expenses';
import type { Expense } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

export function ExpensesListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [extraRows, setExtraRows] = useState<Expense[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const goNew = useCallback(() => navigate('/expenses/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    setExtraRows([]);
    setCursor(null);
  }, [companyId, search, status]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['expenses', companyId, status, search],
    queryFn: () => listExpenses({ companyId: companyId || 'comp-mlima', status, search, limit: 15 }),
    enabled: !!companyId,
  });

  const rows = [...(data?.items ?? []), ...extraRows];
  const nextCursor = cursor ?? data?.meta.nextCursor ?? null;
  const hasMore = cursor ? extraRows.length > 0 && Boolean(nextCursor) : Boolean(data?.meta.hasMore);

  const handleLoadMore = async () => {
    if (!nextCursor || !companyId) return;
    setLoadingMore(true);
    try {
      const res = await listExpenses({ companyId, status, search, cursor: nextCursor, limit: 15 });
      setExtraRows((prev) => [...prev, ...res.items]);
      setCursor(res.meta.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns: DataTableColumn<Expense>[] = [
    {
      key: 'number',
      header: 'Expense #',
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
      key: 'description',
      header: 'Description / Payee',
      render: (r) => (
        <div>
          <div className="text-sm text-[#0F172A] truncate max-w-[260px]">{r.description}</div>
          <div className="text-xs text-[#64748B]">{r.supplierName}</div>
        </div>
      ),
    },
    {
      key: 'project',
      header: 'Project / Site',
      render: (r) => (
        <div>
          <div className="text-sm text-[#0F172A]">{r.projectName}</div>
          {r.siteName && <div className="text-xs text-[#64748B]">{r.siteName}</div>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      sortValue: (r) => Number(r.total),
      render: (r) => <MoneyCell amount={r.total} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Site expenses with Draft → Approved → Paid workflow (press N for new)"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Expense
            </button>
          ) : undefined
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search expense #, payee, description...">
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="approved">Approved</option>
          <option value="paid">Paid</option>
          <option value="void">Void</option>
        </select>
      </FilterBar>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/expenses/${r.id}`)}
        emptyTitle="No expenses found"
        emptyDescription="Record site fuel, safety gear, or subcontractor expenses."
        emptyActionLabel={can('create_document') ? 'New Expense' : undefined}
        onEmptyAction={can('create_document') ? goNew : undefined}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={handleLoadMore}
        totalCount={data?.meta.total}
      />
    </div>
  );
}
