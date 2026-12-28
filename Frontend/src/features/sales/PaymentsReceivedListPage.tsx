import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Plus } from 'lucide-react';
import { listPaymentsReceived, voidPayment } from '../../api/sales';
import type { PaymentReceived } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { ReasonDialog } from '../../components/ReasonDialog';
import { StatusChip } from '../../components/StatusChip';
import { FilterBar } from '../../components/FilterBar';
import { YearFilter } from '../../components/YearFilter';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

export function PaymentsReceivedListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [voidTarget, setVoidTarget] = useState<PaymentReceived | null>(null);
  const [attTarget, setAttTarget] = useState<PaymentReceived | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [year, setYear] = useState<number | null>(null);

  const goNew = useCallback(() => navigate('/sales/payments/new'), [navigate]);
  useListNewShortcut(goNew, can('post_document'));

  const { data: rows = [], isLoading, error, refetch } = useQuery({
    queryKey: ['payments-received', companyId, year],
    queryFn: () => listPaymentsReceived(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const handleVoid = async (reason: string) => {
    if (!voidTarget) return;
    setVoiding(true);
    setActionError(null);
    try {
      await voidPayment(voidTarget.id, reason);
      await qc.invalidateQueries({ queryKey: ['payments-received'] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({ title: 'Receipt cancelled', message: voidTarget.number, variant: 'info' });
      setVoidTarget(null);
    } catch (err) {
      setActionError(err);
    } finally {
      setVoiding(false);
    }
  };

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
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status ?? 'posted',
      render: (r) => <StatusChip status={r.status ?? 'posted'} />,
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

      {actionError ? <ErrorBanner error={actionError} className="mb-4" /> : null}

      <FilterBar>
        <YearFilter value={year} onChange={setYear} />
      </FilterBar>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        rowActions={(r) => (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setAttTarget(r)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
            >
              <Paperclip className="w-3.5 h-3.5" />
              Files
            </button>
            {(r.status ?? 'posted') !== 'void' && can('void_document') ? (
              <button
                type="button"
                onClick={() => setVoidTarget(r)}
                className="text-xs font-medium text-[#B91C1C] hover:underline"
              >
                Cancel
              </button>
            ) : null}
          </div>
        )}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        emptyTitle="No customer payments recorded"
        emptyDescription="Record a TISS, EFT, cheque, or mobile money receipt against open invoices."
        emptyActionLabel={can('post_document') ? 'Receive Payment' : undefined}
        onEmptyAction={can('post_document') ? goNew : undefined}
      />

      <ReasonDialog
        open={Boolean(voidTarget)}
        title={`Cancel receipt ${voidTarget?.number ?? ''}`}
        description="Cancelling reverses the ledger entry and restores open balance on the allocated invoices."
        loading={voiding}
        onConfirm={handleVoid}
        onCancel={() => setVoidTarget(null)}
      />

      {attTarget && (
        <EntityAttachmentsDialog
          open
          onClose={() => setAttTarget(null)}
          entityType="payment"
          entityId={attTarget.id}
          title={`Receipt ${attTarget.number} — ${attTarget.clientName}`}
        />
      )}
    </div>
  );
}
