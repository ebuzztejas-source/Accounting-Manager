import { apiRequest, ApiClientError } from './client';
import {
  advanceViewToSalaryAdvance,
  employeeViewToEmployee,
  payItemViewToEmployeePayItem,
  payrollRunViewToPayrollRun,
  type BackendAdvanceView,
  type BackendEmployeeView,
  type BackendPayItemView,
  type BackendPayrollItemView,
  type BackendPayrollRunView,
} from './mappers';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { buildPayrollLine } from './mock/seedPart2';
import { appendAuditLog, mockDb } from './mock/store';
import type { ApiResponse, Employee, PayrollLine, PayrollRun, SalaryAdvance } from './types';

export async function listEmployees(companyId: string): Promise<Employee[]> {
  const all: Employee[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<Employee[]> = await apiRequest<Employee[], { cursor?: string; limit?: number; q?: string; isActive?: boolean }>({
      method: 'GET',
      url: `/api/v1/employees?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data)
          ? (data as BackendEmployeeView[])
          : (data as { employees?: BackendEmployeeView[] }).employees ?? [];
        return list.map((e) => employeeViewToEmployee(e));
      },
      mockHandler: async () => {
        await mockDelay();
        return { data: mockDb.employees.filter((e) => e.companyId === companyId) };
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export async function getEmployee(id: string): Promise<Employee> {
  const empRes = await apiRequest<Employee>({
    method: 'GET',
    url: `/api/v1/employees/${id}`,
    mapResponse: (d) => employeeViewToEmployee(d as BackendEmployeeView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.employees.find((e) => e.id === id);
      if (!found) throwNotFound('Employee', id, requestId);
      return { data: found };
    },
  });
  try {
    const itemsRes = await apiRequest<Employee['payItems']>({
      method: 'GET',
      url: `/api/v1/employees/${id}/pay-items`,
      mapResponse: (d) => {
        const list = Array.isArray(d)
          ? (d as BackendPayItemView[])
          : (d as { items?: BackendPayItemView[] }).items ?? [];
        return list.map(payItemViewToEmployeePayItem);
      },
      mockHandler: async ({ requestId }) => {
        await mockDelay();
        const emp = mockDb.employees.find((e) => e.id === id);
        if (!emp) throwNotFound('Employee', id, requestId);
        return { data: emp.payItems ?? [] };
      },
    });
    return { ...empRes.data, payItems: itemsRes.data };
  } catch {
    return empRes.data;
  }
}

export interface EmployeeInput {
  fullName: string;
  phone?: string;
  email?: string;
  nidaNo?: string;
  tin?: string;
  nssfNo?: string;
  jobTitle?: string;
  department?: string;
  employmentType?: 'permanent' | 'contract' | 'casual';
  hireDate?: string;
  basicSalary?: string;
  bankName?: string;
  bankAccount?: string;
  projectId?: string;
}

export async function createEmployee(input: EmployeeInput): Promise<Employee> {
  const res = await apiRequest<Employee>({
    method: 'POST',
    url: '/api/v1/employees',
    body: input,
    mapResponse: (d) => employeeViewToEmployee(d as BackendEmployeeView),
    mockHandler: async ({ role: actorRole, requestId }) => {
      await mockDelay();
      assertPermission(actorRole, 'manage_payroll', requestId);
      const created: Employee = {
        id: `emp-${Date.now()}`,
        companyId: 'comp-mlima',
        employeeNo: `EMP-${String(mockDb.employees.length + 1).padStart(4, '0')}`,
        fullName: input.fullName,
        roleTitle: input.jobTitle ?? '',
        department: input.department ?? '',
        tin: input.tin ?? '',
        nssfNo: input.nssfNo ?? '',
        bankName: input.bankName ?? '',
        bankAccountNo: input.bankAccount ?? '',
        phone: input.phone ?? '',
        email: input.email ?? '',
        hireDate: input.hireDate ?? new Date().toISOString().slice(0, 10),
        basicSalary: input.basicSalary ?? '0.00',
        housingAllowance: '0.00',
        transportAllowance: '0.00',
        active: true,
        payItems: [],
      };
      mockDb.employees.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function listAdvances(companyId: string, year?: number): Promise<SalaryAdvance[]> {
  const all: SalaryAdvance[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<SalaryAdvance[]> = await apiRequest<SalaryAdvance[], { cursor?: string; limit?: number; year?: number }>({
      method: 'GET',
      url: `/api/v1/salary-advances?limit=100` + (year ? `&year=${year}` : '') + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data)
          ? (data as BackendAdvanceView[])
          : (data as { advances?: BackendAdvanceView[] }).advances ?? [];
        return list.map(advanceViewToSalaryAdvance);
      },
      mockHandler: async () => {
        await mockDelay();
        return { data: mockDb.advances.filter((a) => a.companyId === companyId) };
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export async function createAdvance(
  companyId: string,
  payload: Omit<SalaryAdvance, 'id' | 'companyId' | 'recoveredAmount' | 'balanceRemaining' | 'status'> & {
    paidFromAccountId?: string;
  }
): Promise<SalaryAdvance> {
  const res = await apiRequest<SalaryAdvance, Record<string, unknown>>({
    method: 'POST',
    url: '/api/v1/salary-advances',
    body: payload,
    mapRequest: (p) => ({
      employeeId: p.employeeId,
      date: p.date,
      amount: p.amount,
      monthlyRecovery: p.monthlyRecovery,
      paidFromAccountId: p.paidFromAccountId || undefined,
    }),
    mapResponse: (data) => advanceViewToSalaryAdvance(data as BackendAdvanceView),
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

export async function listPayrollRuns(companyId: string, year?: number): Promise<PayrollRun[]> {
  const all: PayrollRun[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<PayrollRun[]> = await apiRequest<PayrollRun[], { cursor?: string; limit?: number; year?: number }>({
      method: 'GET',
      url: `/api/v1/payroll/runs?limit=100` + (year ? `&year=${year}` : '') + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data)
          ? (data as BackendPayrollRunView[])
          : (data as { runs?: BackendPayrollRunView[] }).runs ?? [];
        return list.map(payrollRunViewToPayrollRun);
      },
      mockHandler: async () => {
        await mockDelay();
        return { data: mockDb.payrollRuns.filter((r) => r.companyId === companyId) };
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export async function getPayrollRun(id: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'GET',
    url: `/api/v1/payroll/runs/${id}`,
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.payrollRuns.find((r) => r.id === id);
      if (!found) throwNotFound('PayrollRun', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

const MONTH_INDEX: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

export async function createPayrollRun(companyId: string, periodLabel: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun, Record<string, unknown>>({
    method: 'POST',
    url: '/api/v1/payroll/runs',
    body: { periodLabel },
    mapRequest: (p) => {
      const label = String((p as { periodLabel?: string }).periodLabel ?? '');
      const m = label.match(/([A-Za-z]+)\s+(\d{4})/);
      const month = m ? MONTH_INDEX[m[1].toLowerCase()] : undefined;
      const year = m ? Number(m[2]) : new Date().getFullYear();
      const mm = String(month ?? new Date().getMonth() + 1).padStart(2, '0');
      const yy = month ? year : new Date().getFullYear();
      const lastDay = new Date(Date.UTC(yy, month ?? new Date().getMonth() + 1, 0)).getUTCDate();
      return { year: yy, month: month ?? new Date().getMonth() + 1, payDate: `${yy}-${mm}-${String(lastDay).padStart(2, '0')}` };
    },
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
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
        totalGross: lines.reduce((s, l) => s + Number(l.grossPay), 0).toFixed(2),
        totalNssfEmployee: lines.reduce((s, l) => s + Number(l.nssfEmployee), 0).toFixed(2),
        totalPaye: lines.reduce((s, l) => s + Number(l.paye), 0).toFixed(2),
        totalAdvanceRecovery: lines.reduce((s, l) => s + Number(l.advanceRecovery), 0).toFixed(2),
        totalNet: lines.reduce((s, l) => s + Number(l.netPay), 0).toFixed(2),
        totalSdl: lines.reduce((s, l) => s + Number(l.sdl), 0).toFixed(2),
        totalWcf: lines.reduce((s, l) => s + Number(l.wcf), 0).toFixed(2),
      };
      mockDb.payrollRuns.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function patchPayrollItem(
  runId: string,
  itemId: string,
  patch: { overtime?: string; otherDeductions?: string; notes?: string }
): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun, Record<string, unknown>>({
    method: 'PATCH',
    url: `/api/v1/payroll/runs/${runId}/items/${itemId}`,
    body: patch,
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === runId);
      if (!run) throwNotFound('PayrollRun', runId, requestId);
      if (run.status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft payroll runs can be edited.',
          requestId,
          layer: 'service',
        });
      }
      const line = run.lines.find((l) => l.id === itemId || l.employeeId === itemId);
      if (!line) throwNotFound('PayrollItem', itemId, requestId);
      if (patch.overtime !== undefined) line.overtime = patch.overtime;
      if (patch.otherDeductions !== undefined) line.otherDeductions = patch.otherDeductions;
      const emp = mockDb.employees.find((e) => e.id === line.employeeId);
      if (emp) {
        const rebuilt = buildPayrollLine(emp, line.overtime, line.otherDeductions, line.advanceRecovery);
        Object.assign(line, rebuilt, { id: line.id, employeeId: line.employeeId });
      }
      run.totalGross = run.lines.reduce((s, l) => s + Number(l.grossPay), 0).toFixed(2);
      run.totalNet = run.lines.reduce((s, l) => s + Number(l.netPay), 0).toFixed(2);
      run.totalNssfEmployee = run.lines.reduce((s, l) => s + Number(l.nssfEmployee), 0).toFixed(2);
      run.totalPaye = run.lines.reduce((s, l) => s + Number(l.paye), 0).toFixed(2);
      run.totalAdvanceRecovery = run.lines.reduce((s, l) => s + Number(l.advanceRecovery), 0).toFixed(2);
      run.totalSdl = run.lines.reduce((s, l) => s + Number(l.sdl), 0).toFixed(2);
      run.totalWcf = run.lines.reduce((s, l) => s + Number(l.wcf), 0).toFixed(2);
      return { data: { ...run } };
    },
  });
  return res.data;
}

export async function recalculatePayrollRun(
  id: string,
  edits?: Array<{ employeeId: string; overtime: string; otherDeductions: string }>
): Promise<PayrollRun> {
  void edits;
  const res = await apiRequest<PayrollRun>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/recalculate`,
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === id);
      if (!run) throwNotFound('PayrollRun', id, requestId);

      const newLines = run.lines.map((line) => {
        const emp = mockDb.employees.find((e) => e.id === line.employeeId);
        const edit = edits?.find((e) => e.employeeId === line.employeeId);
        if (!emp) return line;
        return buildPayrollLine(
          emp,
          edit?.overtime ?? line.overtime,
          edit?.otherDeductions ?? line.otherDeductions,
          line.advanceRecovery
        );
      });

      run.lines = newLines;
      run.totalGross = newLines.reduce((s, l) => s + Number(l.grossPay), 0).toFixed(2);
      run.totalNssfEmployee = newLines.reduce((s, l) => s + Number(l.nssfEmployee), 0).toFixed(2);
      run.totalPaye = newLines.reduce((s, l) => s + Number(l.paye), 0).toFixed(2);
      run.totalAdvanceRecovery = newLines.reduce((s, l) => s + Number(l.advanceRecovery), 0).toFixed(2);
      run.totalNet = newLines.reduce((s, l) => s + Number(l.netPay), 0).toFixed(2);
      run.totalSdl = newLines.reduce((s, l) => s + Number(l.sdl), 0).toFixed(2);
      run.totalWcf = newLines.reduce((s, l) => s + Number(l.wcf), 0).toFixed(2);
      return { data: { ...run } };
    },
  });
  return res.data;
}

export async function approvePayrollRun(id: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/approve`,
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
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

export async function markPayrollRunPaid(
  id: string,
  payment?: { bankAccountId: string; date: string }
): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun, Record<string, unknown>>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/pay`,
    body: payment ?? {},
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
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
            adv.recoveredAmount = (Number(adv.recoveredAmount) + Number(line.advanceRecovery)).toFixed(2);
            adv.balanceRemaining = (Number(adv.amount) - Number(adv.recoveredAmount)).toFixed(2);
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

export async function voidPayrollRun(id: string, reason: string): Promise<PayrollRun> {
  const res = await apiRequest<PayrollRun, Record<string, unknown>>({
    method: 'POST',
    url: `/api/v1/payroll/runs/${id}/void`,
    body: { reason },
    mapResponse: (data) => payrollRunViewToPayrollRun(data as BackendPayrollRunView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const run = mockDb.payrollRuns.find((r) => r.id === id);
      if (!run) throwNotFound('PayrollRun', id, requestId);
      run.status = 'void' as PayrollRun['status'];
      return { data: { ...run } };
    },
  });
  return res.data;
}

export async function deletePayrollRun(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/payroll/runs/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_payroll', requestId);
      const idx = mockDb.payrollRuns.findIndex((r) => r.id === id);
      if (idx < 0) throwNotFound('PayrollRun', id, requestId);
      if (mockDb.payrollRuns[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft payroll runs can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.payrollRuns.splice(idx, 1);
      return { data: null };
    },
  });
}

export interface PayslipData {
  run: PayrollRun;
  employee: { employeeNo: string; fullName: string; jobTitle?: string | null; department?: string | null; nidaNo?: string | null; tin?: string | null; nssfNo?: string | null; bankName?: string | null; bankAccount?: string | null };
  line: PayrollLine;
}

export async function getPayslip(runId: string, employeeId: string): Promise<PayslipData> {
  const res = await apiRequest<PayslipData>({
    method: 'GET',
    url: `/api/v1/payroll/runs/${runId}/payslips/${employeeId}`,
    mapResponse: (data) => {
      const d = data as {
        run?: BackendPayrollRunView;
        employee?: PayslipData['employee'];
        item?: BackendPayrollItemView;
      };
      const runView = d.run ?? ({} as BackendPayrollRunView);
      const item = d.item;
      return {
        run: payrollRunViewToPayrollRun({ ...runView, items: item ? [item] : [] } as BackendPayrollRunView),
        employee: d.employee ?? {},
        line: item
          ? {
              id: item.id,
              employeeId: item.employeeId,
              employeeNo: item.employeeNo,
              employeeName: item.employeeName,
              roleTitle: item.projectName ?? item.siteName ?? '',
              basicSalary: item.basic,
              allowances: item.allowances,
              overtime: item.overtime,
              grossPay: item.gross,
              nssfEmployee: item.nssfEmployee,
              nssfEmployer: item.nssfEmployer,
              paye: item.paye,
              sdl: item.sdl,
              wcf: item.wcf,
              advanceRecovery: item.advanceRecovery,
              otherDeductions: item.otherDeductions,
              netPay: item.netPay,
            }
          : ({} as PayrollLine),
      };
    },
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const run = mockDb.payrollRuns.find((r) => r.id === runId);
      if (!run) throwNotFound('PayrollRun', runId, requestId);
      const line = run.lines.find((l) => l.employeeId === employeeId);
      if (!line) throwNotFound('PayrollLine', employeeId, requestId);
      const emp = mockDb.employees.find((e) => e.id === employeeId);
      return {
        data: {
          run,
          employee: emp ?? {},
          line,
        } as unknown as PayslipData,
      };
    },
  });
  return res.data;
}
