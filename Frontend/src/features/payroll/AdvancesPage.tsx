import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Plus } from 'lucide-react';
import { createAdvance, listAdvances, listEmployees } from '../../api/payroll';
import type { SalaryAdvance } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { DatePicker } from '../../components/DatePicker';
import { Drawer } from '../../components/Drawer';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { FilterBar } from '../../components/FilterBar';
import { YearFilter } from '../../components/YearFilter';
import { useToast } from '../../components/Toast';
import { formatDate, TODAY_ISO } from '../../lib/dates';

export function AdvancesPage() {
  const { companyId, can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [date, setDate] = useState(TODAY_ISO);
  const [amount, setAmount] = useState('500000.00');
  const [recovery, setRecovery] = useState('250000.00');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [attTarget, setAttTarget] = useState<SalaryAdvance | null>(null);
  const [year, setYear] = useState<number | null>(null);

  const { data: advances = [], isLoading, error, refetch } = useQuery({
    queryKey: ['advances', companyId, year],
    queryFn: () => listAdvances(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const { data: employees = [] } = useQuery({
    queryKey: ['employees', companyId],
    queryFn: () => listEmployees(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const handleCreate = async () => {
    if (!companyId || !employeeId || Number(amount) <= 0) return;
    setSaving(true);
    try {
      const emp = employees.find((e) => e.id === employeeId);
      await createAdvance(companyId, {
        employeeId,
        employeeName: emp?.fullName ?? '',
        date,
        amount,
        monthlyRecovery: recovery,
        reason: reason || 'Staff salary advance',
      });
      await qc.invalidateQueries({ queryKey: ['advances'] });
      setDrawerOpen(false);
      setReason('');
      pushToast({ title: 'Salary advance recorded', variant: 'success' });
    } finally {
      setSaving(false);
    }
  };

  const columns: DataTableColumn<SalaryAdvance>[] = [
    { key: 'emp', header: 'Employee', sortValue: (r) => r.employeeName, render: (r) => <span className="font-medium">{r.employeeName}</span> },
    { key: 'date', header: 'Issued Date', render: (r) => <span className="tabular-nums">{formatDate(r.date)}</span> },
    { key: 'reason', header: 'Reason', render: (r) => r.reason },
    { key: 'status', header: 'Status', render: (r) => <StatusChip status={r.status} /> },
    { key: 'amount', header: 'Advance', align: 'right', render: (r) => <MoneyCell amount={r.amount} /> },
    { key: 'monthly', header: 'Monthly Recovery', align: 'right', render: (r) => <MoneyCell amount={r.monthlyRecovery} /> },
    { key: 'remaining', header: 'Balance Remaining', align: 'right', render: (r) => <MoneyCell amount={r.balanceRemaining} className="font-semibold" /> },
  ];

  return (
    <div>
      <PageHeader
        title="Salary Advances"
        subtitle="Track staff loans and automatic monthly payroll deductions"
        primaryAction={
          can('manage_payroll') ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              Issue Advance
            </button>
          ) : undefined
        }
      />

      <FilterBar>
        <YearFilter value={year} onChange={setYear} />
      </FilterBar>

      <DataTable
        rows={advances}
        columns={columns}
        getRowKey={(r) => r.id}
        rowActions={(r) => (
          <button
            type="button"
            onClick={() => setAttTarget(r)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
          >
            <Paperclip className="w-3.5 h-3.5" />
            Files
          </button>
        )}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        emptyTitle="No salary advances"
        emptyDescription="Issue an advance to recover automatically across future payroll runs."
      />

      <Drawer open={drawerOpen} title="Issue Salary Advance" onClose={() => setDrawerOpen(false)}>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Employee *</label>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="">Select employee...</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.employeeNo} — {e.fullName}</option>
              ))}
            </select>
          </div>
          <DatePicker label="Date Issued" value={date} onChange={setDate} />
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Advance Amount (TZS)</label>
            <MoneyInput value={amount} onChange={setAmount} />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Monthly Recovery (TZS)</label>
            <MoneyInput value={recovery} onChange={setRecovery} />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Reason</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDrawerOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !employeeId}
              onClick={handleCreate}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {saving ? 'Saving...' : 'Issue Advance'}
            </button>
          </div>
        </div>
      </Drawer>

      {attTarget && (
        <EntityAttachmentsDialog
          open
          onClose={() => setAttTarget(null)}
          entityType="salary_advance"
          entityId={attTarget.id}
          title={`Advance — ${attTarget.employeeName}`}
        />
      )}
    </div>
  );
}
