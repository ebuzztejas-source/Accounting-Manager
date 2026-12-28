import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listInvoices } from '../../api/sales';
import type { Invoice } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate, yearRange } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';
import { YearFilter } from '../../components/YearFilter';

export function InvoicesListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [year, setYear] = useState<number | null>(null);
  const [extraRows, setExtraRows] = useState<Invoice[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const goNew = useCallback(() => navigate('/sales/invoices/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    setExtraRows([]);
    setCursor(null);
  }, [companyId, search, status, year]);

  const dateRange = year ? yearRange(year) : {};
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['invoices', companyId, status, search, year],
    queryFn: () => listInvoices({ companyId: companyId || 'comp-mlima', status, search, ...dateRange, limit: 15 }),
    enabled: !!companyId,
  });

  const rows = [...(data?.items ?? []), ...extraRows];
  const nextCursor = cursor ?? data?.meta.nextCursor ?? null;
  const hasMore = cursor ? extraRows.length > 0 && Boolean(nextCursor) : Boolean(data?.meta.nextCursor);

  const handleLoadMore = async () => {
    if (!nextCursor || !companyId) return;
    setLoadingMore(true);
    try {
      const res = await listInvoices({ companyId, status, search, ...dateRange, cursor: nextCursor, limit: 15 });
      setExtraRows((prev) => [...prev, ...res.items]);
      setCursor(res.meta.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns: DataTableColumn<Invoice>[] = [
    {
      key: 'number',
      header: 'Invoice #',
      sortValue: (r) => r.number,
      render: (r) => <span className="font-medium text-[#1E5AA8] whitespace-nowrap">{r.number}</span>,
    },
    {
      key: 'client',
      header: 'Client',
      sortValue: (r) => r.clientName,
      render: (r) => <span className="truncate max-w-[210px] inline-block">{r.clientName}</span>,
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
      key: 'issueDate',
      header: 'Issue Date',
      sortValue: (r) => r.issueDate,
      render: (r) => <span className="tabular-nums whitespace-nowrap">{formatDate(r.issueDate)}</span>,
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
        title="Sales Invoices"
        subtitle="Interim payment certificates and tax invoices (press N for new)"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
          ) : undefined
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search invoice #, client, project...">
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
        onRowClick={(r) => navigate(`/sales/invoices/${r.id}`)}
        emptyTitle="No invoices found"
        emptyDescription="Create an invoice to bill your construction client with 18% VAT."
        emptyActionLabel={can('create_document') ? 'New Invoice' : undefined}
        onEmptyAction={can('create_document') ? goNew : undefined}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}
