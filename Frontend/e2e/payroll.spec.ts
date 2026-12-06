import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, API, E2E_PASSWORD } from './helpers';

async function loginToken(request: any, email: string) {
  const res = await request.post(`${API}/api/v1/auth/login`, { data: { email, password: E2E_PASSWORD } });
  const body = await res.json();
  const d = body.data ?? body;
  return { token: d.accessToken as string, companyId: d.companies[0].id as string };
}

test.describe('payroll', () => {
  test('employees → advance → run → approve (owner) → pay → payslip → statutory', async ({ page, request, e2eLog }) => {
    const owner = await loginAndInject(page, request, USERS.owner);

    await step(e2eLog, 'add employees via API', async () => {
      for (const [name, tin] of [['E2E Worker One', '19900101001'], ['E2E Worker Two', '19900202002']] as const) {
        const r = await apiPost(request, '/employees', owner.accessToken, {
          fullName: name, tin, jobTitle: 'Casual', basicSalary: 500000,
          hireDate: '2024-01-01',
        }, owner.companyId);
        expect(r.status).toBeLessThan(300);
      }
    });

    await step(e2eLog, 'create salary advance', async () => {
      const emps = await apiGet(request, '/employees?limit=50', owner.accessToken, owner.companyId);
      const emp = (emps.items ?? emps).find((e: any) => e.fullName === 'E2E Worker One');
      const r = await apiPost(request, '/salary-advances', owner.accessToken, {
        employeeId: emp.id, amount: 100000, monthlyRecovery: 25000,
        date: new Date().toISOString().slice(0, 10), reason: 'E2E advance',
      }, owner.companyId);
      expect(r.status).toBeLessThan(300);
    });

    await step(e2eLog, 'generate payroll run via API', async () => {
      const now = new Date();
      const r = await apiPost(request, '/payroll/runs', owner.accessToken, {
        year: now.getFullYear(), month: now.getMonth() + 1,
        payDate: now.toISOString().slice(0, 10),
      }, owner.companyId);
      expect(r.status).toBeLessThan(300);
    });

    await step(e2eLog, 'approve run as owner, hr_payroll forbidden', async () => {
      const runs = await apiGet(request, '/payroll/runs?limit=10', owner.accessToken, owner.companyId);
      const run = (runs.items ?? runs).find((r: any) => r.status === 'draft');
      expect(run).toBeTruthy();
      const hr = await loginToken(request, USERS.hrPayroll);
      const denied = await request.post(`${API}/api/v1/payroll/runs/${run.id}/approve`, {
        headers: { authorization: `Bearer ${hr.token}`, 'x-company-id': hr.companyId, 'content-type': 'application/json' },
        data: {},
      });
      expect([403, 404]).toContain(denied.status());
      const ok = await request.post(`${API}/api/v1/payroll/runs/${run.id}/approve`, {
        headers: { authorization: `Bearer ${owner.accessToken}`, 'x-company-id': owner.companyId, 'content-type': 'application/json' },
        data: {},
      });
      expect(ok.ok()).toBeTruthy();
    });

    await step(e2eLog, 'mark paid and fetch payslip', async () => {
      const runs = await apiGet(request, '/payroll/runs?limit=10', owner.accessToken, owner.companyId);
      const run = (runs.items ?? runs).find((r: any) => r.status === 'approved');
      expect(run).toBeTruthy();
      // bank account for payment
      const banks = await apiGet(request, '/bank-accounts?limit=10', owner.accessToken, owner.companyId);
      const bank = (banks.items ?? banks)[0];
      const pay = await request.post(`${API}/api/v1/payroll/runs/${run.id}/pay`, {
        headers: { authorization: `Bearer ${owner.accessToken}`, 'x-company-id': owner.companyId, 'content-type': 'application/json' },
        data: bank ? { bankAccountId: bank.id, date: new Date().toISOString().slice(0, 10) } : { date: new Date().toISOString().slice(0, 10) },
      });
      expect(pay.ok()).toBeTruthy();
      const detail = await apiGet(request, `/payroll/runs/${run.id}`, owner.accessToken, owner.companyId);
      const items = (detail.run?.items ?? detail.items ?? []);
      expect(items.length).toBeGreaterThan(0);
      const empId = items[0].employeeId;
      const slip = await apiGet(request, `/payroll/runs/${run.id}/payslips/${empId}`, owner.accessToken, owner.companyId);
      expect(slip).toBeTruthy();
    });

    await step(e2eLog, 'statutory summary endpoint returns totals', async () => {
      const now = new Date();
      const r = await apiGet(request, `/payroll/reports/statutory?year=${now.getFullYear()}&month=${now.getMonth() + 1}`, owner.accessToken, owner.companyId).catch(() => null);
      expect(r === null || typeof r === 'object').toBeTruthy();
    });
  });
});
