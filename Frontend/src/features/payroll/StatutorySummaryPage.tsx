import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { listPayrollRuns } from '../../api/payroll';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { Skeleton } from '../../components/Skeleton';
import { FilterBar } from '../../components/FilterBar';
import { YearFilter } from '../../components/YearFilter';
import { addMoney, formatTZS, sumMoney } from '../../lib/money';

export function StatutorySummaryPage() {
  const { companyId } = useAuth();
  const [year, setYear] = useState<number | null>(null);

  const { data: runs = [], isLoading, error, refetch } = useQuery({
    queryKey: ['payroll-runs', companyId, year],
    queryFn: () => listPayrollRuns(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const latest = runs[0];

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (error) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  const totalNssfCombined = latest ? sumMoney(latest.lines.map((l) => addMoney(l.nssfEmployee, l.nssfEmployer))) : '0.00';

  return (
    <div className="print-container">
      <FilterBar rightSlot={<YearFilter value={year} onChange={setYear} />} />

      <PrintLetterhead documentTitle={`STATUTORY PAYROLL SUMMARY — ${latest?.periodLabel ?? ''}`} />
      <PageHeader
        title="Statutory Summary"
        subtitle={`Tanzania TRA PAYE, NSSF (10%+10%), SDL (3.5%), and WCF (0.5%)${latest ? ` — ${latest.periodLabel}` : ''}`}
        primaryAction={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            <Printer className="w-4 h-4" />
            Print Statutory Return
          </button>
        }
      />

      {!latest ? (
        <div className="card-surface p-6 text-sm text-[#64748B]">No payroll runs available yet.</div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
            <KpiCard label="PAYE Payable (TRA)" value={latest.totalPaye} helperText="Monthly withholding tax" />
            <KpiCard label="NSSF Total (20%)" value={totalNssfCombined} helperText="10% Employee + 10% Employer" />
            <KpiCard label="SDL (3.5%)" value={latest.totalSdl} helperText="Skills & Development Levy" />
            <KpiCard label="WCF (0.5%)" value={latest.totalWcf} helperText="Workers Compensation Fund" />
          </div>

          <div className="card-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Employee</th>
                    <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">Gross Pay</th>
                    <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">PAYE</th>
                    <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">NSSF Emp (10%)</th>
                    <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">NSSF Co (10%)</th>
                    <th scope="col" className="px-3 py-2.5 text-right text-xs font-semibold text-[#64748B]">SDL (3.5%)</th>
                    <th scope="col" className="px-4 py-2.5 text-right text-xs font-semibold text-[#64748B]">WCF (0.5%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {latest.lines.map((l) => (
                    <tr key={l.id} className="h-[40px] hover:bg-[#F1F5F9]">
                      <td className="px-4 py-2 font-medium">{l.employeeName}</td>
                      <td className="px-3 py-2 text-right"><MoneyCell amount={l.grossPay} /></td>
                      <td className="px-3 py-2 text-right"><MoneyCell amount={l.paye} /></td>
                      <td className="px-3 py-2 text-right"><MoneyCell amount={l.nssfEmployee} /></td>
                      <td className="px-3 py-2 text-right"><MoneyCell amount={l.nssfEmployer} /></td>
                      <td className="px-3 py-2 text-right"><MoneyCell amount={l.sdl} /></td>
                      <td className="px-4 py-2 text-right"><MoneyCell amount={l.wcf} /></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-[#E2E8F0] font-semibold">
                  <tr className="h-[40px]">
                    <td className="px-4 py-2 text-xs text-[#64748B] uppercase">Totals</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatTZS(latest.totalGross)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatTZS(latest.totalPaye)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatTZS(latest.totalNssfEmployee)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatTZS(latest.totalNssfEmployee)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatTZS(latest.totalSdl)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatTZS(latest.totalWcf)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
