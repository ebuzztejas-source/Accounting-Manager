import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { createPayrollRun, listPayrollRuns } from '../../api/payroll';
import type { PayrollRun } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { FilterBar } from '../../components/FilterBar';
import { YearFilter } from '../../components/YearFilter';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';

export function PayrollRunsListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [year, setYear] = useState<number | null>(null);

  const { data: runs = [], isLoading, error, refetch } = useQuery({
    queryKey: ['payroll-runs', companyId, year],
    queryFn: () => listPayrollRuns(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const handleCreateRun = async () => {
    if (!companyId) return;
    setCreating(true);
    try {
      const run = await createPayrollRun(companyId, 'December 2026');
      await qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      pushToast({ title: 'Payroll run created', message: run.number, variant: 'success' });
      navigate(`/payroll/runs/${run.id}`);
    } catch (err) {
      pushToast({
        title: 'Could not create payroll run',
        message: err instanceof Error ? err.message : 'Unknown error',
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  };

  const columns: DataTableColumn<PayrollRun>[] = [
    { key: 'number', header: 'Run #', render: (r) => <span className="font-medium text-[#1E5AA8]">{r.number}</span> },
    { key: 'period', header: 'Payroll Period', render: (r) => r.periodLabel },
    { key: 'payDate', header: 'Pay Date', render: (r) => <span className="tabular-nums">{formatDate(r.payDate)}</span> },
    { key: 'staff', header: 'Employees', align: 'right', render: (r) => <span className="tabular-nums">{r.itemCount ?? r.lines.length}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusChip status={r.status} /> },
    { key: 'gross', header: 'Total Gross', align: 'right', render: (r) => <MoneyCell amount={r.totalGross} /> },
    { key: 'net', header: 'Total Net Pay', align: 'right', render: (r) => <MoneyCell amount={r.totalNet} className="font-semibold" /> },
  ];

  return (
    <div>
      <PageHeader
        title="Payroll Runs"
        subtitle="Monthly Tanzania payroll with PAYE, NSSF 10%, SDL 3.5%, and WCF 0.5%"
        primaryAction={
          can('manage_payroll') ? (
            <button
              type="button"
              disabled={creating}
              onClick={handleCreateRun}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              {creating ? 'Generating...' : 'New December 2026 Run'}
            </button>
          ) : undefined
        }
      />

      <FilterBar>
        <YearFilter value={year} onChange={setYear} />
      </FilterBar>

      <DataTable
        rows={runs}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/payroll/runs/${r.id}`)}
        emptyTitle="No payroll runs yet"
        emptyDescription="Generate a payroll run for active employees."
      />
    </div>
  );
}
