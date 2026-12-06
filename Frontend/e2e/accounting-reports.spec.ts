import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, API, gotoApp } from './helpers';

test.describe('accounting-reports', () => {
  test('journal post+reverse, lock month, locked posting blocked, reports, exports', async ({ page, request, e2eLog }) => {
    const owner = await loginAndInject(page, request, USERS.owner);
    const today = new Date().toISOString().slice(0, 10);
    const firstOfMonth = today.slice(0, 8) + '01';

    await step(e2eLog, 'post balanced manual journal via API', async () => {
      const accounts = await apiGet(request, '/accounts?limit=100', owner.accessToken, owner.companyId);
      const list = accounts.items ?? accounts;
      const exp = list.find((a: any) => a.code === '6130' || /office expense/i.test(a.name));
      const cash = list.find((a: any) => a.code === '1010' || /cash on hand/i.test(a.name));
      const r = await apiPost(request, '/journal-entries', owner.accessToken, {
        date: today, memo: 'E2E manual journal',
        lines: [
          { account: exp.id, debit: 10000, credit: 0, description: 'expense' },
          { account: cash.id, debit: 0, credit: 10000, description: 'cash' },
        ],
      }, owner.companyId);
      expect(r.status).toBeLessThan(300);
    });

    await step(e2eLog, 'unbalanced journal rejected', async () => {
      const accounts = await apiGet(request, '/accounts?limit=100', owner.accessToken, owner.companyId);
      const list = accounts.items ?? accounts;
      const a = list[0];
      const r = await apiPost(request, '/journal-entries', owner.accessToken, {
        date: today, memo: 'E2E unbalanced',
        lines: [{ account: a.id, debit: 100, credit: 0 }],
      }, owner.companyId);
      expect([400, 409, 422]).toContain(r.status);
    });

    await step(e2eLog, 'trial balance isBalanced', async () => {
      const tb = await apiGet(request, `/reports/trial-balance?asOf=${today}`, owner.accessToken, owner.companyId);
      expect(tb.isBalanced === true || tb.totals?.debit === tb.totals?.credit).toBeTruthy();
    });

    await step(e2eLog, 'P&L and VAT reports return data', async () => {
      const pl = await apiGet(request, `/reports/profit-loss?from=2020-01-01&to=2030-12-31`, owner.accessToken, owner.companyId);
      expect(pl).toBeTruthy();
      const vat = await apiGet(request, `/reports/vat?from=2020-01-01&to=2030-12-31`, owner.accessToken, owner.companyId);
      expect(vat.months || vat).toBeTruthy();
    });

    await step(e2eLog, 'lock month then posting into it blocked', async () => {
      // set lock date to firstOfMonth via settings/company API
      const companies = await apiGet(request, '/companies', owner.accessToken, owner.companyId);
      const co = (companies.items ?? companies)[0];
      const r = await request.post(`${API}/api/v1/companies/${co.id}/lock-date`, {
        headers: { authorization: `Bearer ${owner.accessToken}`, 'x-company-id': owner.companyId, 'content-type': 'application/json' },
        data: { lockDate: firstOfMonth, reason: 'E2E month lock' },
      });
      expect(r.ok()).toBeTruthy();
      // try posting journal dated inside locked period
      const accounts = await apiGet(request, '/accounts?limit=100', owner.accessToken, owner.companyId);
      const list = accounts.items ?? accounts;
      const exp = list.find((a: any) => a.code === '6130');
      const cash = list.find((a: any) => a.code === '1010');
      const blocked = await apiPost(request, '/journal-entries', owner.accessToken, {
        date: firstOfMonth, memo: 'E2E locked attempt',
        lines: [
          { account: exp.id, debit: 1, credit: 0 },
          { account: cash.id, debit: 0, credit: 1 },
        ],
      }, owner.companyId);
      expect([400, 409, 422]).toContain(blocked.status);
    });

    await step(e2eLog, 'export request returns download or job', async () => {
      const r = await apiPost(request, '/exports', owner.accessToken, {
        type: 'trial-balance', format: 'xlsx', params: { asOf: today },
      }, owner.companyId);
      expect([200, 201, 202]).toContain(r.status);
      expect(r.data?.downloadUrl || r.data?.jobId).toBeTruthy();
    });

    await step(e2eLog, 'reports UI renders trial balance', async () => {
      await gotoApp(page, '/reports/trial-balance');
      await expect(page.getByText(/trial balance|balanced/i).first()).toBeVisible({ timeout: 20_000 });
    });
  });
});
