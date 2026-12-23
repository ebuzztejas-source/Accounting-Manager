import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, FileSpreadsheet } from 'lucide-react';
import { listCashVouchers, transitionVoucherStatus } from '../../api/expenses';
import { runExportAndDownload } from '../../api/exports';
import { listPayrollRuns } from '../../api/payroll';
import type { CashVoucher } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';

export function ApprovalsPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [confirmVoucher, setConfirmVoucher] = useState<CashVoucher | null>(null);
  const [approving, setApproving] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);

  const handleExport = async (type: 'cash-vouchers' | 'payroll-runs', label: string) => {
    setExporting(type);
    try {
      await runExportAndDownload(
        { type, format: 'xlsx', params: {} },
        {
          onPreparing: () =>
            pushToast({ title: 'Preparing your file', message: 'The export is being generated.', variant: 'info' }),
        },
      );
      pushToast({ title: 'Export ready', message: `${label} downloaded.`, variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'Could not generate the export.',
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const vouchersQuery = useQuery({
    queryKey: ['approvals', 'vouchers', companyId],
    queryFn: () => listCashVouchers({ companyId: companyId || '', status: 'draft', limit: 100 }),
    enabled: !!companyId,
  });

  const payrollQuery = useQuery({
    queryKey: ['approvals', 'payroll', companyId],
    queryFn: async () => {
      const runs = await listPayrollRuns(companyId || '');
      return runs.filter((r) => r.status === 'draft');
    },
    enabled: !!companyId && can('approve_payroll'),
  });

  const vouchers = vouchersQuery.data?.items ?? [];
  const payrollRuns = payrollQuery.data ?? [];

  const handleApprove = async () => {
    if (!confirmVoucher) return;
    setApproving(true);
    try {
      await transitionVoucherStatus(confirmVoucher.id, 'approved');
      pushToast({ title: 'Voucher approved', variant: 'success' });
      setConfirmVoucher(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['approvals'] }),
        queryClient.invalidateQueries({ queryKey: ['cash-vouchers'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      ]);
    } catch (err) {
      pushToast({
        title: 'Approval failed',
        message: err instanceof Error ? err.message : 'Could not approve the voucher.',
        variant: 'error',
      });
    } finally {
      setApproving(false);
    }
  };

  const voucherColumns: DataTableColumn<CashVoucher>[] = [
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
    { key: 'payee', header: 'Payee', sortValue: (r) => r.payeeName, render: (r) => r.payeeName },
    {
      key: 'purpose',
      header: 'Purpose',
      render: (r) => <span className="truncate max-w-[280px] inline-block">{r.purpose}</span>,
    },
    { key: 'project', header: 'Project', render: (r) => r.projectName },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold" />,
    },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        can('approve_voucher') ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmVoucher(r);
            }}
            className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-white bg-[#15803D] hover:bg-green-700 rounded-[6px]"
          >
            <Check className="w-3.5 h-3.5" />
            Approve
          </button>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Pending Approvals"
        subtitle="Cash vouchers and payroll runs waiting for sign-off — one place instead of WhatsApp groups"
        secondaryActions={
          <>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => handleExport('cash-vouchers', 'Cash vouchers export')}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-60"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {exporting === 'cash-vouchers' ? 'Exporting…' : 'Vouchers (.xlsx)'}
            </button>
            {can('approve_payroll') && (
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleExport('payroll-runs', 'Payroll runs export')}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4" />
                {exporting === 'payroll-runs' ? 'Exporting…' : 'Payroll (.xlsx)'}
              </button>
            )}
          </>
        }
      />

      <section className="mb-8">
        <h2 className="text-sm font-semibold text-[#0F172A] mb-3">
          Cash vouchers ({vouchers.length})
        </h2>
        <DataTable
          rows={vouchers}
          columns={voucherColumns}
          getRowKey={(r) => r.id}
          loading={vouchersQuery.isLoading}
          error={vouchersQuery.error}
          onRetry={() => vouchersQuery.refetch()}
          onRowClick={(r) => navigate(`/cash-vouchers/${r.id}`)}
          emptyTitle="No vouchers waiting for approval"
          emptyDescription="New cash vouchers submitted by your team will appear here."
        />
      </section>

      {can('approve_payroll') && (
        <section>
          <h2 className="text-sm font-semibold text-[#0F172A] mb-3">
            Payroll runs ({payrollRuns.length})
          </h2>
          {payrollRuns.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-[6px] px-4 py-8 text-center text-sm text-[#64748B]">
              No payroll runs waiting for approval
            </div>
          ) : (
            <div className="bg-white border border-[#E2E8F0] rounded-[6px] divide-y divide-[#F1F5F9]">
              {payrollRuns.map((run) => (
                <div key={run.id} className="flex items-center justify-between px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#0F172A]">
                      {run.number} — {run.periodLabel}
                    </div>
                    <div className="text-xs text-[#64748B] mt-0.5">
                      Pay date {formatDate(run.payDate)} · Net <MoneyCell amount={run.totalNet} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusChip status={run.status} />
                    <Link
                      to={`/payroll/runs/${run.id}`}
                      className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-[#1E5AA8] border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-[6px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Review & approve
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirmVoucher !== null}
        title="Approve cash voucher?"
        description={
          confirmVoucher
            ? `Approve ${confirmVoucher.number} for ${confirmVoucher.payeeName} (TZS ${confirmVoucher.amount})?`
            : ''
        }
        confirmLabel="Approve"
        loading={approving}
        onConfirm={handleApprove}
        onCancel={() => setConfirmVoucher(null)}
      />
    </div>
  );
}
