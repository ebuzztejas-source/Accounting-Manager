import { Download, Printer, X } from 'lucide-react';
import { openDocumentPdf } from '../../api/exports';
import { isModuleMocked } from '../../api/client';
import type { PayrollLine, PayrollRun } from '../../api/types';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { formatDate } from '../../lib/dates';
import { formatTZS, sumMoney } from '../../lib/money';

interface PayslipModalProps {
  open: boolean;
  run: PayrollRun;
  line: PayrollLine;
  onClose: () => void;
}

export function PayslipModal({ open, run, line, onClose }: PayslipModalProps) {
  if (!open) return null;

  const totalDeductions = sumMoney([line.nssfEmployee, line.paye, line.advanceRecovery, line.otherDeductions]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
      <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-xl max-w-xl w-full p-6 print-container">
        <div className="flex items-center justify-between mb-4 no-print">
          <h2 className="text-base font-semibold text-[#0F172A]">Employee Payslip Preview</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Payslip
            </button>
            {!isModuleMocked('payroll') && (
              <button
                type="button"
                onClick={() =>
                  openDocumentPdf(`/api/v1/payroll/runs/${run.id}/payslips/${line.employeeId}/pdf`).catch(() => undefined)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1 text-[#64748B] hover:text-[#0F172A]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <PrintLetterhead documentTitle={`PAYSLIP — ${run.periodLabel}`} />

        <div className="border border-[#E2E8F0] rounded-[6px] p-4 space-y-4">
          <div className="flex justify-between border-b border-[#E2E8F0] pb-3 text-sm">
            <div>
              <div className="font-semibold text-[#0F172A]">{line.employeeName}</div>
              <div className="text-xs text-[#64748B]">{line.employeeNo} · {line.roleTitle}</div>
            </div>
            <div className="text-right text-xs text-[#64748B]">
              <div>Period: <strong className="text-[#0F172A]">{run.periodLabel}</strong></div>
              <div>Pay Date: {formatDate(run.payDate)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
            <div>
              <div className="text-xs font-semibold text-[#64748B] uppercase mb-2">Earnings</div>
              <div className="space-y-1.5">
                <div className="flex justify-between"><span>Basic Salary</span><span className="tabular-nums">{formatTZS(line.basicSalary)}</span></div>
                <div className="flex justify-between"><span>Allowances</span><span className="tabular-nums">{formatTZS(line.allowances)}</span></div>
                <div className="flex justify-between"><span>Overtime</span><span className="tabular-nums">{formatTZS(line.overtime)}</span></div>
                <div className="flex justify-between border-t border-[#E2E8F0] pt-1.5 font-semibold">
                  <span>Gross Pay</span><span className="tabular-nums">{formatTZS(line.grossPay)}</span>
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#64748B] uppercase mb-2">Deductions</div>
              <div className="space-y-1.5">
                <div className="flex justify-between"><span>NSSF (10%)</span><span className="tabular-nums">{formatTZS(line.nssfEmployee)}</span></div>
                <div className="flex justify-between"><span>PAYE (TRA)</span><span className="tabular-nums">{formatTZS(line.paye)}</span></div>
                <div className="flex justify-between"><span>Advance Recovery</span><span className="tabular-nums">{formatTZS(line.advanceRecovery)}</span></div>
                <div className="flex justify-between"><span>Other Deductions</span><span className="tabular-nums">{formatTZS(line.otherDeductions)}</span></div>
                <div className="flex justify-between border-t border-[#E2E8F0] pt-1.5 font-semibold">
                  <span>Total Deductions</span><span className="tabular-nums">{formatTZS(totalDeductions)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-slate-50 border border-[#E2E8F0] rounded-[6px] px-4 py-3 flex items-center justify-between">
            <span className="text-sm font-semibold text-[#0F172A]">Net Pay Transferred</span>
            <span className="text-lg font-bold tabular-nums text-[#15803D]">{formatTZS(line.netPay)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
