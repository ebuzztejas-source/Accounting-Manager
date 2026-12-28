import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listCashVouchers } from '../../api/expenses';
import type { CashVoucher } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { formatDate, yearRange } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';
import { YearFilter } from '../../components/YearFilter';

export function CashVouchersListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [year, setYear] = useState<number | null>(null);
  const dateRange = year ? yearRange(year) : {};

  const goNew = useCallback(() => navigate('/cash-vouchers/new'), [navigate]);
  useListNewShortcut(goNew, can('create_document'));

  useEffect(() => {
    // reset on filter change
  }, [companyId, search, status, year]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['cash-vouchers', companyId, status, search, year],
    queryFn: () => listCashVouchers({ companyId: companyId || 'comp-mlima', status, search, ...dateRange, limit: 50 }),
    enabled: !!companyId,
  });

  const columns: DataTableColumn<CashVoucher>[] = [
    {
      key: 'number',
      header: 'Voucher #',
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
      key: 'payee',
      header: 'Payee',
      sortValue: (r) => r.payeeName,
      render: (r) => r.payeeName,
    },
    {
      key: 'purpose',
      header: 'Purpose',
      render: (r) => <span className="truncate max-w-[260px] inline-block">{r.purpose}</span>,
    },
    {
      key: 'project',
      header: 'Project',
      render: (r) => r.projectName,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Cash Vouchers"
        subtitle="Site petty cash imprest vouchers with approval workflow"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Cash Voucher
            </button>
          ) : undefined
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search voucher #, payee, purpose...">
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
        <YearFilter value={year} onChange={setYear} />
      </FilterBar>

      <DataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/cash-vouchers/${r.id}`)}
        emptyTitle="No cash vouchers found"
        emptyDescription="Create a petty cash voucher for site casual labour or urgent sundries."
        emptyActionLabel={can('create_document') ? 'New Cash Voucher' : undefined}
        onEmptyAction={can('create_document') ? goNew : undefined}
      />
    </div>
  );
}
