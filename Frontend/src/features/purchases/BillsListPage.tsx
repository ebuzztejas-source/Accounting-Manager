import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Upload } from 'lucide-react';
import { listBills } from '../../api/purchases';
import type { Bill } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate, yearRange } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';
import { YearFilter } from '../../components/YearFilter';

export function BillsListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [year, setYear] = useState<number | null>(null);
  const [extraRows, setExtraRows] = useState<Bill[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const goNew = useCallback(() => navigate('/purchases/bills/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    setExtraRows([]);
    setCursor(null);
  }, [companyId, search, status, year]);

  const dateRange = year ? yearRange(year) : {};
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['bills', companyId, status, search, year],
    queryFn: () => listBills({ companyId: companyId || 'comp-mlima', status, search, ...dateRange, limit: 15 }),
    enabled: !!companyId,
  });

  const rows = [...(data?.items ?? []), ...extraRows];
  const nextCursor = cursor ?? data?.meta.nextCursor ?? null;
  const hasMore = cursor ? extraRows.length > 0 && Boolean(nextCursor) : Boolean(data?.meta.nextCursor);

  const handleLoadMore = async () => {
    if (!nextCursor || !companyId) return;
    setLoadingMore(true);
    try {
      const res = await listBills({ companyId, status, search, ...dateRange, cursor: nextCursor, limit: 15 });
      setExtraRows((prev) => [...prev, ...res.items]);
      setCursor(res.meta.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns: DataTableColumn<Bill>[] = [
    {
      key: 'number',
      header: 'Bill #',
      sortValue: (r) => r.number,
      render: (r) => (
        <div>
          <div className="font-medium text-[#1E5AA8]">{r.number}</div>
          <div className="text-[11px] text-[#64748B] font-mono">{r.supplierBillNumber}</div>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier',
      sortValue: (r) => r.supplierName,
      render: (r) => <span className="truncate max-w-[200px] inline-block">{r.supplierName}</span>,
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
      key: 'dueDate',
      header: 'Due Date',
      sortValue: (r) => r.dueDate,
      render: (r) => <span className="tabular-nums whitespace-nowrap text-[#64748B]">{formatDate(r.dueDate)}</span>,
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
      render: (r) => <MoneyCell amount={r.total} currency={r.currency} />,
    },
    {
      key: 'balance',
      header: 'Balance Due',
      align: 'right',
      sortValue: (r) => Number(r.balanceDue),
      render: (r) => <MoneyCell amount={r.balanceDue} currency={r.currency} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Supplier Bills"
        subtitle="Material deliveries, plant hire, and subcontractor bills with EFD receipts (press N for new)"
        primaryAction={
          <div className="flex items-center gap-2">
            {can('create_document') ? (
              <button
                type="button"
                onClick={() => navigate('/purchases/bills/import')}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Upload className="w-4 h-4" />
                Import CSV
              </button>
            ) : null}
            {can('create_document') ? (
              <button
                type="button"
                onClick={goNew}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                New Bill
              </button>
            ) : null}
          </div>
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search bill #, supplier, EFD ref...">
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="posted">Posted</option>
          <option value="partially_paid">Partially paid</option>
          <option value="paid">Paid</option>
          <option value="overdue">Overdue</option>
          <option value="void">Cancelled</option>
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
        onRowClick={(r) => navigate(`/purchases/bills/${r.id}`)}
        emptyTitle="No supplier bills recorded"
        emptyDescription="Record a supplier bill and attach the EFD tax receipt."
        emptyActionLabel={can('create_document') ? 'New Bill' : undefined}
        onEmptyAction={can('create_document') ? goNew : undefined}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}
