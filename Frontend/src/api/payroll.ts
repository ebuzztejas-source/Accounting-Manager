import { addMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest } from './client';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { buildPayrollLine } from './mock/seedPart2';
import { appendAuditLog, mockDb } from './mock/store';
import type { Employee, PayrollLine, PayrollRun, SalaryAdvance } from './types';

export async function listEmployees(companyId: string): Promise<Employee[]> {
  const res = await apiRequest<Employee[]>({
    method: 'GET',
    url: `/api/v1/payroll/employees?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.employees.filter((e) => e.companyId === companyId) };
    },
  });
  return res.data;
}

export async function getEmployee(id: string): Promise<Employee> {
  const res = await apiRequest<Employee>({
    method: 'GET',
    url: `/api/v1/payroll/employees/${id}`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.employees.find((e) => e.id === id);
      if (!found) throwNotFound('Employee', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function listAdvances(companyId: string): Promise<SalaryAdvance[]> {
  const res = await apiRequest<SalaryAdvance[]>({
    method: 'GET',
    url: `/api/v1/payroll/advances?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.advances.filter((a) => a.companyId === companyId) };
    },
  });
  return res.data;
}

export async function createAdvance(
  companyId: string,
  payload: Omit<SalaryAdvance, 'id' | 'companyId' | 'recoveredAmount' | 'balanceRemaining' | 'status'>
): Promise<SalaryAdvance> {
  const res = await apiRequest<SalaryAdvance>({
    method: 'POST',
    url: '/api/v1/payroll/advances',
    body: payload,
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const created: SalaryAdvance = {
        ...payload,
        id: `adv-${Date.now()}`,
        companyId,
        recoveredAmount: '0.00',
        balanceRemaining: payload.amount,
        status: 'active',
      };
      mockDb.advances.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function listPayrollRuns(companyId: string): Promise<PayrollRun[]> {
  const res = await apiRequest<PayrollRun[]>({
    method: 'GET',
    url: `/api/v1/payroll/runs?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.payrollRuns.filter((r) => r.companyId === companyId) };
    },
  });
  return res.data;
}

export async function getPayrollRun(id: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'GET',
    url: `/api/v1/payroll/runs/${id}`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.payrollRuns.find((r) => r.id === id);
      if (!found) throwNotFound('PayrollRun', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function createPayrollRun(companyId: string, periodLabel: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'POST',
    url: '/api/v1/payroll/runs',
    body: { periodLabel },
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const emps = mockDb.employees.filter((e) => e.companyId === companyId && e.active);
      const lines = emps.map((emp) => {
        const activeAdv = mockDb.advances.find((a) => a.employeeId === emp.id && a.status === 'active');
        const recovery = activeAdv ? activeAdv.monthlyRecovery : '0.00';
        return buildPayrollLine(emp, '0.00', '0.00', recovery);
      });
      const created: PayrollRun = {
        id: `payrun-${Date.now()}`,
        companyId,
        number: `PR-2026-${String(mockDb.payrollRuns.length + 12).padStart(2, '0')}`,
        periodLabel,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        payDate: '2026-12-28',
        status: 'draft',
        lines,
        totalGross: sumMoney(lines.map((l) => l.grossPay)),
        totalNssfEmployee: sumMoney(lines.map((l) => l.nssfEmployee)),
        totalPaye: sumMoney(lines.map((l) => l.paye)),
        totalAdvanceRecovery: sumMoney(lines.map((l) => l.advanceRecovery)),
        totalNet: sumMoney(lines.map((l) => l.netPay)),
        totalSdl: sumMoney(lines.map((l) => l.sdl)),
        totalWcf: sumMoney(lines.map((l) => l.wcf)),
      };
      mockDb.payrollRuns.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function recalculatePayrollRun(
  id: string,
  edits: Array<{ employeeId: string; overtime: string; otherDeductions: string }>
): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'PUT',
    url: `/api/v1/payroll/runs/${id}/recalculate`,
    body: { edits },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === id);
      if (!run) throwNotFound('PayrollRun', id, requestId);

      const newLines: PayrollLine[] = run.lines.map((line) => {
        const emp = mockDb.employees.find((e) => e.id === line.employeeId);
        const edit = edits.find((e) => e.employeeId === line.employeeId);
        if (!emp) return line;
        return buildPayrollLine(
          emp,
          edit?.overtime ?? line.overtime,
          edit?.otherDeductions ?? line.otherDeductions,
          line.advanceRecovery
        );
      });

      run.lines = newLines;
      run.totalGross = sumMoney(newLines.map((l) => l.grossPay));
      run.totalNssfEmployee = sumMoney(newLines.map((l) => l.nssfEmployee));
      run.totalPaye = sumMoney(newLines.map((l) => l.paye));
      run.totalAdvanceRecovery = sumMoney(newLines.map((l) => l.advanceRecovery));
      run.totalNet = sumMoney(newLines.map((l) => l.netPay));
      run.totalSdl = sumMoney(newLines.map((l) => l.sdl));
      run.totalWcf = sumMoney(newLines.map((l) => l.wcf));
      return { data: { ...run } };
    },
  });
  return res.data;
}

export async function approvePayrollRun(id: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/approve`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'approve_payroll', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === id);
      if (!run) throwNotFound('PayrollRun', id, requestId);
      run.status = 'approved';
      run.approvedBy = 'Current Owner';
      run.approvedAt = new Date().toISOString();
      appendAuditLog({
        companyId: run.companyId,
        userId: 'usr-1',
        userName: 'Current Owner',
        recordType: 'PayrollRun',
        recordId: run.id,
        recordLabel: run.number,
        action: 'approve',
        summary: `Approved payroll run ${run.number} (${run.periodLabel})`,
        changes: [{ field: 'status', before: 'draft', after: 'approved' }],
      });
      return { data: { ...run } };
    },
  });
  return res.data;
}

export async function markPayrollRunPaid(id: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/mark-paid`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'mark_payroll_paid', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === id);
      if (!run) throwNotFound('PayrollRun', id, requestId);
      run.status = 'paid';
      run.paidAt = new Date().toISOString();
      for (const line of run.lines) {
        if (Number(line.advanceRecovery) > 0) {
          const adv = mockDb.advances.find((a) => a.employeeId === line.employeeId && a.status === 'active');
          if (adv) {
            adv.recoveredAmount = addMoney(adv.recoveredAmount, line.advanceRecovery);
            adv.balanceRemaining = subMoney(adv.amount, adv.recoveredAmount);
            if (Number(adv.balanceRemaining) <= 0) {
              adv.balanceRemaining = '0.00';
              adv.status = 'recovered';
            }
          }
        }
      }
      return { data: { ...run } };
    },
  });
  return res.data;
}
