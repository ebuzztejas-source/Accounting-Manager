import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Check, CreditCard, FileText } from 'lucide-react';
import { approvePayrollRun, getPayrollRun, markPayrollRunPaid, recalculatePayrollRun } from '../../api/payroll';
import type { PayrollLine } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { formatTZS } from '../../lib/money';
import { PayslipModal } from './PayslipModal';

export function PayrollRunDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { pushToast } = useToast();

  const { data: run, isLoading, error, refetch } = useQuery({
    queryKey: ['payroll-run', id],
    queryFn: () => getPayrollRun(id!),
    enabled: !!id,
  });

  const [edits, setEdits] = useState<Record<string, { overtime: string; otherDeductions: string }>>({});
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [payslipLine, setPayslipLine] = useState<PayrollLine | null>(null);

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
      const payload = Object.entries(edits).map(([employeeId, v]) => ({
        employeeId,
        overtime: v.overtime,
        otherDeductions: v.otherDeductions,
      }));
      await recalculatePayrollRun(run.id, payload);
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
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
      await markPayrollRunPaid(run.id);
      await qc.invalidateQueries({ queryKey: ['payroll-run', id] });
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      await qc.invalidateQueries({ queryKey: ['advances'] });
      setConfirmPaid(false);
      pushToast({ title: 'Payroll marked as paid', variant: 'success' });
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
              <button
                type="button"
                disabled={busy}
                onClick={handleRecalc}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Calculator className="w-4 h-4" />
                Recalculate
              </button>
            )}
            {run.status === 'approved' && can('mark_payroll_paid') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmPaid(true)}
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

      {payslipLine && (
        <PayslipModal open run={run} line={payslipLine} onClose={() => setPayslipLine(null)} />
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

      <ConfirmDialog
        open={confirmPaid}
        title="Mark payroll run as paid?"
        description="This records salary disbursements and deducts monthly advance recoveries."
        confirmLabel="Mark Paid"
        loading={busy}
        onConfirm={handleMarkPaid}
        onCancel={() => setConfirmPaid(false)}
      />
    </div>
  );
}
