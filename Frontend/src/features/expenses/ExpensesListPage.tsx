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
import { formatDate, yearRange } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';
import { YearFilter } from '../../components/YearFilter';

export function ExpensesListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [vatTreatment, setVatTreatment] = useState('all');
  const [year, setYear] = useState<number | null>(null);
  const [extraRows, setExtraRows] = useState<Expense[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const dateRange = year ? yearRange(year) : {};

  const goNew = useCallback(() => navigate('/expenses/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    setExtraRows([]);
    setCursor(null);
  }, [companyId, search, status, vatTreatment, year]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['expenses', companyId, status, vatTreatment, search, year],
    queryFn: () => listExpenses({ companyId: companyId || 'comp-mlima', status, vatTreatment, search, ...dateRange, limit: 15 }),
    enabled: !!companyId,
  });

  const rows = [...(data?.items ?? []), ...extraRows];
  const nextCursor = cursor ?? data?.meta.nextCursor ?? null;
  const hasMore = cursor ? extraRows.length > 0 && Boolean(nextCursor) : Boolean(data?.meta.nextCursor);

  const handleLoadMore = async () => {
    if (!nextCursor || !companyId) return;
    setLoadingMore(true);
    try {
      const res = await listExpenses({ companyId, status, vatTreatment, search, ...dateRange, cursor: nextCursor, limit: 15 });
      setExtraRows((prev) => [...prev, ...res.items]);
      setCursor(res.meta.nextCursor ?? null);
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
      key: 'vatTreatment',
      header: 'VAT',
      render: (r) => {
        const t = r.vatTreatment ?? 'standard';
        if (t === 'exempt') {
          return <span className="text-xs font-medium px-2 py-0.5 rounded border bg-amber-50 text-[#B45309] border-amber-200">Exempt</span>;
        }
        if (t === 'non_creditable') {
          return <span className="text-xs font-medium px-2 py-0.5 rounded border bg-orange-50 text-[#C2410C] border-orange-200">Non-creditable</span>;
        }
        return Number(r.vatAmount) > 0 ? (
          <span className="text-xs text-[#64748B]">VAT {r.vatAmount}</span>
        ) : (
          <span className="text-xs text-[#CBD5E1]">—</span>
        );
      },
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
          <option value="void">Cancelled</option>
        </select>
        <select
          aria-label="Filter by VAT treatment"
          value={vatTreatment}
          onChange={(e) => setVatTreatment(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All VAT treatments</option>
          <option value="standard">VAT Purchase</option>
          <option value="exempt">Exempt</option>
          <option value="non_creditable">Non-creditable VAT</option>
        </select>
        <YearFilter value={year} onChange={setYear} />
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
      />
    </div>
  );
}
