import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Check, CreditCard, FileText, Paperclip, Trash2 } from 'lucide-react';
import { approvePayrollRun, deletePayrollRun, getPayrollRun, getPayslip, markPayrollRunPaid, patchPayrollItem, recalculatePayrollRun, voidPayrollRun } from '../../api/payroll';
import { listBankAccounts } from '../../api/banking';
import type { PayrollLine } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Drawer } from '../../components/Drawer';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { ReasonDialog } from '../../components/ReasonDialog';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatDate, TODAY_ISO } from '../../lib/dates';
import { formatTZS } from '../../lib/money';
import { PayslipModal } from './PayslipModal';

export function PayrollRunDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: run, isLoading, error, refetch } = useQuery({
    queryKey: ['payroll-run', id],
    queryFn: () => getPayrollRun(id!),
    enabled: !!id,
  });

  const { data: banks = [] } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || ''),
    enabled: !!companyId,
  });

  const [edits, setEdits] = useState<Record<string, { overtime: string; otherDeductions: string }>>({});
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payBankAccountId, setPayBankAccountId] = useState('');
  const [payDate, setPayDate] = useState(TODAY_ISO);
  const [payslipLine, setPayslipLine] = useState<PayrollLine | null>(null);
  const [attOpen, setAttOpen] = useState(false);

  const { data: payslip } = useQuery({
    queryKey: ['payslip', id, payslipLine?.employeeId],
    queryFn: () => getPayslip(id!, payslipLine!.employeeId),
    enabled: !!id && !!payslipLine,
  });

  useEffect(() => {
    if (run) {
      const map: Record<string, { overtime: string; otherDeductions: string }> = {};
      for (const l of run.lines) {
        map[l.employeeId] = { overtime: l.overtime, otherDeductions: l.otherDeductions };
      }
      setEdits(map);
    }
  }, [run]);

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !run) return <ErrorBanner error={error ?? new Error('Payroll run not found')} onRetry={() => refetch()} />;

  const isEditable = run.status === 'draft' && can('manage_payroll');

  const handleRecalc = async () => {
    setBusy(true);
    setActionError(null);
    try {
      // PATCH each changed draft row individually (server recomputes that row
      // and the run totals), then ask the backend to recalculate the run.
      for (const line of run.lines) {
        const v = edits[line.employeeId];
        if (!v) continue;
        if (v.overtime !== line.overtime || v.otherDeductions !== line.otherDeductions) {
          await patchPayrollItem(run.id, line.id, {
            overtime: v.overtime,
            otherDeductions: v.otherDeductions,
          });
        }
      }
      await recalculatePayrollRun(run.id);
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      pushToast({ title: 'Payroll recalculated', message: 'PAYE, NSSF, and Net Pay updated', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await approvePayrollRun(run.id);
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      setConfirmApprove(false);
      pushToast({ title: 'Payroll run approved', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await markPayrollRunPaid(run.id, { bankAccountId: payBankAccountId, date: payDate });
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      await qc.invalidateQueries({ queryKey: ['advances'] });
      setPayOpen(false);
      pushToast({ title: 'Payroll marked as paid', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await deletePayrollRun(run.id);
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.removeQueries({ queryKey: ['payroll-run', run.id] });
      pushToast({ title: 'Payroll run draft deleted', message: run.number, variant: 'info' });
      navigate('/payroll/runs', { replace: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
      setConfirmDeleteOpen(false);
    }
  };

  const handleVoid = async (reason: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await voidPayrollRun(run.id, reason);
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      setVoidOpen(false);
      pushToast({ title: 'Payroll run cancelled', message: run.number, variant: 'info' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={`Payroll Run ${run.number} — ${run.periodLabel}`}
        subtitle={`Pay date ${formatDate(run.payDate)} · ${run.lines.length} employees`}
        backTo="/payroll/runs"
        backLabel="Back to Payroll Runs"
        secondaryActions={
          <>
            <StatusChip status={run.status} />
            {isEditable && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRecalc}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
                >
                  <Calculator className="w-4 h-4" />
                  Recalculate
                </button>
              </>
            )}
            {run.status === 'approved' && can('manage_payroll') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setVoidOpen(true)}
                className="h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
              >
                Cancel
              </button>
            )}
            {run.status === 'approved' && can('mark_payroll_paid') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPayBankAccountId(banks[0]?.id ?? '');
                  setPayDate(run.payDate || TODAY_ISO);
                  setPayOpen(true);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#15803D] hover:bg-green-800 rounded-[6px]"
              >
                <CreditCard className="w-4 h-4" />
                Mark Paid
              </button>
            )}
          </>
        }
        primaryAction={
          run.status === 'draft' && can('approve_payroll') ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmApprove(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Check className="w-4 h-4" />
              Approve Run (Owner)
            </button>
          ) : undefined
        }
      />

      {actionError ? <ErrorBanner error={actionError} className="mb-4" /> : null}

      <div className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm min-w-[980px]">
            <thead className="bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-3 py-2.5 text-left text-xs font-semibold text-[#64748B]">Employee</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B]">Basic + Allow.</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B] w-32">Overtime</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B]">Gross Pay</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B]">NSSF (10%)</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B]">PAYE</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B]">Adv. Rec.</th>
                <th scope="col" className="px-2 py-2.5 text-right text-xs font-semibold text-[#64748B] w-32">Other Ded.</th>
                <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">Net Pay</th>
                <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">Payslip</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {run.lines.map((line) => {
                const edit = edits[line.employeeId] ?? { overtime: line.overtime, otherDeductions: line.otherDeductions };
                return (
                  <tr key={line.id} className="h-[44px] hover:bg-[#F1F5F9]">
                    <td className="px-3 py-2">
                      <div className="font-medium text-[#0F172A]">{line.employeeName}</div>
                      <div className="text-[11px] text-[#64748B]">{line.employeeNo} · {line.roleTitle}</div>
                    </td>
                    <td className="px-2 py-2 text-right"><MoneyCell amount={line.basicSalary} /></td>
                    <td className="px-2 py-2">
                      <MoneyInput
                        disabled={!isEditable}
                        ariaLabel={`Overtime for ${line.employeeName}`}
                        value={edit.overtime}
                        onChange={(v) =>
                          setEdits((prev) => ({
                            ...prev,
                            [line.employeeId]: { ...edit, overtime: v },
                          }))
                        }
                      />
                    </td>
                    <td className="px-2 py-2 text-right font-medium"><MoneyCell amount={line.grossPay} /></td>
                    <td className="px-2 py-2 text-right"><MoneyCell amount={line.nssfEmployee} /></td>
                    <td className="px-2 py-2 text-right"><MoneyCell amount={line.paye} /></td>
                    <td className="px-2 py-2 text-right"><MoneyCell amount={line.advanceRecovery} /></td>
                    <td className="px-2 py-2">
                      <MoneyInput
                        disabled={!isEditable}
                        ariaLabel={`Other deductions for ${line.employeeName}`}
                        value={edit.otherDeductions}
                        onChange={(v) =>
                          setEdits((prev) => ({
                            ...prev,
                            [line.employeeId]: { ...edit, otherDeductions: v },
                          }))
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-[#15803D]"><MoneyCell amount={line.netPay} /></td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setPayslipLine(line)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Payslip
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-[#E2E8F0] font-semibold">
              <tr className="h-[44px]">
                <td colSpan={3} className="px-3 py-2 text-right text-xs text-[#64748B] uppercase">Totals</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(run.totalGross)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(run.totalNssfEmployee)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(run.totalPaye)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(run.totalAdvanceRecovery)}</td>
                <td className="px-2 py-2" />
                <td className="px-3 py-2 text-right tabular-nums text-[#15803D]">{formatTZS(run.totalNet)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="card-surface p-4 mt-5 flex items-center gap-3">
        <Paperclip className="w-4 h-4 text-[#64748B]" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-[#0F172A]">Attachments</div>
          <div className="text-xs text-[#64748B]">
            Bank payment slip, signed payroll sheet, or supporting documents
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAttOpen(true)}
          className="h-8 px-3 text-xs font-medium text-[#1E5AA8] bg-white border border-[#BFDBFE] hover:bg-blue-50 rounded-[6px]"
        >
          Manage files
        </button>
      </div>

      {payslipLine && (
        <PayslipModal
          open
          run={payslip?.run ?? run}
          line={payslip?.line ?? payslipLine}
          onClose={() => setPayslipLine(null)}
        />
      )}

      <ConfirmDialog
        open={confirmApprove}
        title="Approve payroll run?"
        description="Only the company owner can approve payroll runs. Approving locks salary figures for bank payment."
        confirmLabel="Approve Payroll"
        loading={busy}
        onConfirm={handleApprove}
        onCancel={() => setConfirmApprove(false)}
      />

      <Drawer open={payOpen} title="Mark Payroll as Paid" onClose={() => setPayOpen(false)}>
        <div className="space-y-4">
          <p className="text-xs text-[#64748B]">
            Records salary disbursements from the selected bank account and deducts monthly advance recoveries.
          </p>
          <div>
            <label htmlFor="pay-bank" className="block text-xs font-medium text-[#0F172A] mb-1">
              Paying Bank Account
            </label>
            <select
              id="pay-bank"
              value={payBankAccountId}
              onChange={(e) => setPayBankAccountId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              {banks.map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.accountNumber})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pay-date" className="block text-xs font-medium text-[#0F172A] mb-1">
              Payment Date
            </label>
            <input
              id="pay-date"
              type="date"
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPayOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !payBankAccountId}
              onClick={handleMarkPaid}
              className="px-4 py-2 text-sm font-medium text-white bg-[#15803D] rounded-[6px] disabled:opacity-50"
            >
              {busy ? 'Posting...' : 'Mark Paid'}
            </button>
          </div>
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft payroll run?"
        description="This permanently deletes the draft payroll run and its calculated lines."
        confirmLabel="Delete Draft"
        tone="danger"
        loading={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ReasonDialog
        open={voidOpen}
        title="Cancel payroll run"
        description="Cancelling this payroll run reverses its accrual entry."
        loading={busy}
        onConfirm={handleVoid}
        onCancel={() => setVoidOpen(false)}
      />

      {attOpen && (
        <EntityAttachmentsDialog
          open
          onClose={() => setAttOpen(false)}
          entityType="payroll_run"
          entityId={run.id}
          title={`Payroll run ${run.number}`}
        />
      )}
    </div>
  );
}
