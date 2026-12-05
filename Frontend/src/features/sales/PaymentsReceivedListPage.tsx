import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listPaymentsReceived } from '../../api/sales';
import type { PaymentReceived } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { formatDate } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

export function PaymentsReceivedListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();

  const goNew = useCallback(() => navigate('/sales/payments/new'), [navigate]);
  useListNewShortcut(goNew, can('post_document'));

  const { data: rows = [], isLoading, error, refetch } = useQuery({
    queryKey: ['payments-received', companyId],
    queryFn: () => listPaymentsReceived(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const columns: DataTableColumn<PaymentReceived>[] = [
    {
      key: 'number',
      header: 'Receipt #',
      sortValue: (r) => r.number,
      render: (r) => <span className="font-medium text-[#1E5AA8]">{r.number}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      sortValue: (r) => r.date,
      render: (r) => <span className="tabular-nums">{formatDate(r.date)}</span>,
    },
    {
      key: 'client',
      header: 'Client',
      sortValue: (r) => r.clientName,
      render: (r) => r.clientName,
    },
    {
      key: 'account',
      header: 'Deposited To',
      render: (r) => r.bankAccountName,
    },
    {
      key: 'reference',
      header: 'Reference',
      render: (r) => <span className="font-mono text-xs text-[#64748B]">{r.reference}</span>,
    },
    {
      key: 'amount',
      header: 'Amount Received',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold text-[#15803D]" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Payments Received"
        subtitle="Client receipts allocated against open sales invoices"
        primaryAction={
          can('post_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              Receive Payment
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
        emptyTitle="No customer payments recorded"
        emptyDescription="Record a TISS, EFT, cheque, or mobile money receipt against open invoices."
        emptyActionLabel={can('post_document') ? 'Receive Payment' : undefined}
        onEmptyAction={can('post_document') ? goNew : undefined}
      />
    </div>
  );
}
