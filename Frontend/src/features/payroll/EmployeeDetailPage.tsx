import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getEmployee, listAdvances, listPayrollRuns } from '../../api/payroll';
import type { PayrollLine, PayrollRun } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { Tabs } from '../../components/Tabs';
import { formatDate } from '../../lib/dates';
import { formatTZS, sumMoney } from '../../lib/money';
import { PayslipModal } from './PayslipModal';

export function EmployeeDetailPage() {
  const { id } = useParams();
  const { companyId } = useAuth();
  const [tab, setTab] = useState<'profile' | 'pay_items' | 'advances' | 'payslips'>('profile');
  const [selectedPayslip, setSelectedPayslip] = useState<{ run: PayrollRun; line: PayrollLine } | null>(null);

  const { data: employee, isLoading, error, refetch } = useQuery({
    queryKey: ['employee', id],
    queryFn: () => getEmployee(id!),
    enabled: !!id,
  });

  const { data: advances = [] } = useQuery({
    queryKey: ['advances', companyId],
    queryFn: () => listAdvances(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ['payroll-runs', companyId],
    queryFn: () => listPayrollRuns(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (error || !employee) return <ErrorBanner error={error ?? new Error('Employee not found')} onRetry={() => refetch()} />;

  const empAdvances = advances.filter((a) => a.employeeId === employee.id);
  const empPayslips = runs
    .map((run) => {
      const line = run.lines.find((l) => l.employeeId === employee.id);
      return line ? { run, line } : null;
    })
    .filter((x): x is { run: PayrollRun; line: PayrollLine } => x !== null);

  return (
    <div>
      <PageHeader
        title={employee.fullName}
        subtitle={`${employee.employeeNo} · ${employee.roleTitle} · ${employee.department}`}
        backTo="/payroll/employees"
        backLabel="Back to Employees"
      />

      <Tabs
        className="mb-4"
        activeTab={tab}
        onChange={(t) => setTab(t as typeof tab)}
        tabs={[
          { id: 'profile', label: 'Profile' },
          { id: 'pay_items', label: 'Pay items', count: employee.payItems.length },
          { id: 'advances', label: 'Advances', count: empAdvances.length },
          { id: 'payslips', label: 'Payslips', count: empPayslips.length },
        ]}
      />

      {tab === 'profile' && (
        <div className="card-surface p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
          <div><div className="text-xs text-[#64748B]">Employee No</div><div className="font-mono mt-0.5">{employee.employeeNo}</div></div>
          <div><div className="text-xs text-[#64748B]">TRA TIN</div><div className="font-mono mt-0.5">{employee.tin}</div></div>
          <div><div className="text-xs text-[#64748B]">NSSF Number</div><div className="font-mono mt-0.5">{employee.nssfNo}</div></div>
          <div><div className="text-xs text-[#64748B]">Bank Account</div><div className="mt-0.5">{employee.bankName} · {employee.bankAccountNo}</div></div>
          <div><div className="text-xs text-[#64748B]">Phone</div><div className="mt-0.5">{employee.phone}</div></div>
          <div><div className="text-xs text-[#64748B]">Email</div><div className="mt-0.5">{employee.email}</div></div>
          <div><div className="text-xs text-[#64748B]">Hire Date</div><div className="mt-0.5">{formatDate(employee.hireDate)}</div></div>
          <div><div className="text-xs text-[#64748B]">Assigned Project</div><div className="mt-0.5">{employee.projectName ?? 'Head Office'}</div></div>
        </div>
      )}

      {tab === 'pay_items' && (
        <div className="card-surface overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Pay Component</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Type</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Taxable (PAYE)</th>
                <th scope="col" className="px-4 py-2.5 text-right text-xs font-semibold text-[#64748B]">Monthly Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              <tr className="h-[40px]"><td className="px-4 py-2 font-medium">Basic Salary</td><td className="px-4 py-2">Earning</td><td className="px-4 py-2">Yes</td><td className="px-4 py-2 text-right"><MoneyCell amount={employee.basicSalary} /></td></tr>
              <tr className="h-[40px]"><td className="px-4 py-2 font-medium">Housing Allowance</td><td className="px-4 py-2">Earning</td><td className="px-4 py-2">Yes</td><td className="px-4 py-2 text-right"><MoneyCell amount={employee.housingAllowance} /></td></tr>
              <tr className="h-[40px]"><td className="px-4 py-2 font-medium">Transport Allowance</td><td className="px-4 py-2">Earning</td><td className="px-4 py-2">Yes</td><td className="px-4 py-2 text-right"><MoneyCell amount={employee.transportAllowance} /></td></tr>
            </tbody>
            <tfoot className="bg-slate-50 border-t border-[#E2E8F0] font-semibold">
              <tr className="h-[40px]">
                <td colSpan={3} className="px-4 py-2 text-right text-xs text-[#64748B] uppercase">Total Standard Gross</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatTZS(sumMoney([employee.basicSalary, employee.housingAllowance, employee.transportAllowance]))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {tab === 'advances' && (
        <div className="card-surface overflow-hidden">
          {empAdvances.length === 0 ? (
            <div className="p-6 text-sm text-[#64748B]">No salary advances for this employee.</div>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Date</th>
                  <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Reason</th>
                  <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Status</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Amount</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {empAdvances.map((a) => (
                  <tr key={a.id} className="h-[40px]">
                    <td className="px-4 py-2 tabular-nums">{formatDate(a.date)}</td>
                    <td className="px-4 py-2">{a.reason}</td>
                    <td className="px-4 py-2"><StatusChip status={a.status} /></td>
                    <td className="px-4 py-2 text-right"><MoneyCell amount={a.amount} /></td>
                    <td className="px-4 py-2 text-right font-semibold"><MoneyCell amount={a.balanceRemaining} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'payslips' && (
        <div className="card-surface overflow-hidden">
          {empPayslips.length === 0 ? (
            <div className="p-6 text-sm text-[#64748B]">No payslips generated yet.</div>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Payroll Run</th>
                  <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Period</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Gross</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">PAYE + NSSF</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Net Pay</th>
                  <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Payslip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {empPayslips.map(({ run, line }) => (
                  <tr key={run.id} className="h-[40px] hover:bg-[#F1F5F9]">
                    <td className="px-4 py-2 font-medium text-[#1E5AA8]">{run.number}</td>
                    <td className="px-4 py-2">{run.periodLabel}</td>
                    <td className="px-4 py-2 text-right"><MoneyCell amount={line.grossPay} /></td>
                    <td className="px-4 py-2 text-right"><MoneyCell amount={sumMoney([line.paye, line.nssfEmployee])} /></td>
                    <td className="px-4 py-2 text-right font-semibold"><MoneyCell amount={line.netPay} /></td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedPayslip({ run, line })}
                        className="text-xs font-medium text-[#1E5AA8] hover:underline"
                      >
                        View / Print
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {selectedPayslip && (
        <PayslipModal
          open
          run={selectedPayslip.run}
          line={selectedPayslip.line}
          onClose={() => setSelectedPayslip(null)}
        />
      )}
    </div>
  );
}
