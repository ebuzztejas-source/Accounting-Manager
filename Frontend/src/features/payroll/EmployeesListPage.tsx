import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { listEmployees } from '../../api/payroll';
import type { Employee } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { sumMoney } from '../../lib/money';

export function EmployeesListPage() {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');

  const { data: employees = [], isLoading, error, refetch } = useQuery({
    queryKey: ['employees', companyId],
    queryFn: () => listEmployees(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const filtered = employees.filter((e) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      e.fullName.toLowerCase().includes(q) ||
      e.employeeNo.toLowerCase().includes(q) ||
      e.roleTitle.toLowerCase().includes(q)
    );
  });

  const columns: DataTableColumn<Employee>[] = [
    { key: 'no', header: 'Emp #', render: (r) => <span className="font-mono text-xs text-[#64748B]">{r.employeeNo}</span> },
    { key: 'name', header: 'Full Name', sortValue: (r) => r.fullName, render: (r) => <span className="font-medium text-[#1E5AA8]">{r.fullName}</span> },
    { key: 'role', header: 'Role / Dept', render: (r) => <span>{r.roleTitle} · <span className="text-xs text-[#64748B]">{r.department}</span></span> },
    { key: 'project', header: 'Assigned Project', render: (r) => r.projectName ?? 'Head Office' },
    { key: 'nssf', header: 'NSSF No', render: (r) => <span className="font-mono text-xs">{r.nssfNo}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusChip status={r.active ? 'active' : 'on_hold'} /> },
    {
      key: 'gross',
      header: 'Monthly Gross',
      align: 'right',
      sortValue: (r) => Number(r.basicSalary),
      render: (r) => <MoneyCell amount={sumMoney([r.basicSalary, r.housingAllowance, r.transportAllowance])} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Employees"
        subtitle="Staff roster, TRA TINs, NSSF numbers, and bank remittance accounts"
        primaryAction={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/payroll/runs')}
              className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              Go to Payroll Runs
            </button>
            <button
              type="button"
              onClick={() => navigate('/payroll/employees/new')}
              className="h-9 px-4 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              Add Employee
            </button>
          </div>
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search employee name, ID, role..." />

      <DataTable
        rows={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/payroll/employees/${r.id}`)}
        emptyTitle="No employees found"
        emptyDescription="Employees for this company will appear here."
      />
    </div>
  );
}
