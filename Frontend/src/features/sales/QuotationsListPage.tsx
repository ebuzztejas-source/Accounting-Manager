import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listQuotations } from '../../api/sales';
import type { Quotation } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';
import { YearFilter } from '../../components/YearFilter';

export function QuotationsListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [year, setYear] = useState<number | null>(null);
  const [extraRows, setExtraRows] = useState<Quotation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const goNew = useCallback(() => navigate('/sales/quotations/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    setExtraRows([]);
    setCursor(null);
  }, [companyId, search, status, year]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['quotations', companyId, status, search, year],
    queryFn: () => listQuotations({ companyId: companyId || 'comp-mlima', status, search, year: year ?? undefined, limit: 15 }),
    enabled: !!companyId,
  });

  const rows = [...(data?.items ?? []), ...extraRows];
  const nextCursor = cursor ?? data?.meta.nextCursor ?? null;
  const hasMore = cursor ? extraRows.length > 0 && Boolean(nextCursor) : Boolean(data?.meta.nextCursor);

  const handleLoadMore = async () => {
    if (!nextCursor || !companyId) return;
    setLoadingMore(true);
    try {
      const res = await listQuotations({ companyId, status, search, year: year ?? undefined, cursor: nextCursor, limit: 15 });
      setExtraRows((prev) => [...prev, ...res.items]);
      setCursor(res.meta.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns: DataTableColumn<Quotation>[] = [
    {
      key: 'number',
      header: 'Quotation #',
      sortValue: (r) => r.number,
      render: (r) => <span className="font-medium text-[#1E5AA8] whitespace-nowrap">{r.number}</span>,
    },
    {
      key: 'client',
      header: 'Client',
      sortValue: (r) => r.clientName,
      render: (r) => <span className="truncate max-w-[220px] inline-block">{r.clientName}</span>,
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
      key: 'validUntil',
      header: 'Valid Until',
      sortValue: (r) => r.validUntil,
      render: (r) => <span className="tabular-nums whitespace-nowrap text-[#64748B]">{formatDate(r.validUntil)}</span>,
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
      render: (r) => <MoneyCell amount={r.total} currency={r.currency} className="font-medium" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Quotations"
        subtitle="Project tenders, BOQ estimates, and client proposals (press N for new)"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Quotation
            </button>
          ) : undefined
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search quotation # or client...">
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="posted">Posted</option>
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
        onRowClick={(r) => navigate(`/sales/quotations/${r.id}`)}
        emptyTitle="No quotations yet"
        emptyDescription="Create your first construction quotation to send to a client."
        emptyActionLabel={can('create_document') ? 'New Quotation' : undefined}
        onEmptyAction={can('create_document') ? goNew : undefined}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}
