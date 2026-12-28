import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Plus } from 'lucide-react';
import { listPaymentsMade } from '../../api/purchases';
import { voidPayment } from '../../api/sales';
import type { PaymentMade } from '../../api/types';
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

export function PaymentsMadeListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [voidTarget, setVoidTarget] = useState<PaymentMade | null>(null);
  const [attTarget, setAttTarget] = useState<PaymentMade | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [year, setYear] = useState<number | null>(null);

  const goNew = useCallback(() => navigate('/purchases/payments/new'), [navigate]);
  useListNewShortcut(goNew, can('post_document'));

  const { data: rows = [], isLoading, error, refetch } = useQuery({
    queryKey: ['payments-made', companyId, year],
    queryFn: () => listPaymentsMade(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const handleVoid = async (reason: string) => {
    if (!voidTarget) return;
    setVoiding(true);
    setActionError(null);
    try {
      await voidPayment(voidTarget.id, reason);
      await qc.invalidateQueries({ queryKey: ['payments-made'] });
      await qc.invalidateQueries({ queryKey: ['bills'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({ title: 'Payment cancelled', message: voidTarget.number, variant: 'info' });
      setVoidTarget(null);
    } catch (err) {
      setActionError(err);
    } finally {
      setVoiding(false);
    }
  };

  const columns: DataTableColumn<PaymentMade>[] = [
    {
      key: 'number',
      header: 'Payment #',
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
      key: 'supplier',
      header: 'Supplier',
      sortValue: (r) => r.supplierName,
      render: (r) => r.supplierName,
    },
    {
      key: 'account',
      header: 'Paid From',
      render: (r) => r.bankAccountName,
    },
    {
      key: 'reference',
      header: 'Reference',
      render: (r) => <span className="font-mono text-xs text-[#64748B]">{r.reference}</span>,
    },
    {
      key: 'amount',
      header: 'Amount Paid',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold" />,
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
        title="Payments Made"
        subtitle="Supplier remittances allocated against posted bills"
        primaryAction={
          can('post_document') ? (
            <button
              type="button"
              onClick={goNew}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              Pay Supplier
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
        emptyTitle="No supplier payments recorded"
        emptyDescription="Record a bank or mobile money remittance against open supplier bills."
        emptyActionLabel={can('post_document') ? 'Pay Supplier' : undefined}
        onEmptyAction={can('post_document') ? goNew : undefined}
      />

      <ReasonDialog
        open={Boolean(voidTarget)}
        title={`Cancel payment ${voidTarget?.number ?? ''}`}
        description="Cancelling reverses the ledger entry and restores open balance on the allocated supplier bills."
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
          title={`Payment ${attTarget.number} — ${attTarget.supplierName}`}
        />
      )}
    </div>
  );
}
