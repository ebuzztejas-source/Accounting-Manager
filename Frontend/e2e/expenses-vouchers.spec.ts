import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, API, E2E_PASSWORD, gotoApp } from './helpers';

async function loginToken(request: any, email: string) {
  const res = await request.post(`${API}/api/v1/auth/login`, { data: { email, password: E2E_PASSWORD } });
  const body = await res.json();
  const d = body.data ?? body;
  return { token: d.accessToken as string, companyId: d.companies[0].id as string };
}

test.describe('expenses-vouchers', () => {
  test('voucher draft → approve (accountant) → pay; data_entry cannot approve', async ({ page, request, e2eLog }) => {
    const owner = await loginAndInject(page, request, USERS.owner);
    // Voucher form requires a project — seed one via API.
    const proj = await apiPost(request, '/projects', owner.accessToken, {
      code: `V${Date.now() % 100000}`, name: 'E2E Voucher Project',
    }, owner.companyId);
    expect(proj.status).toBeLessThan(300);
    let voucherId = '';

    await step(e2eLog, 'create voucher draft via UI', async () => {
      await gotoApp(page, '/cash-vouchers/new');
      await page.locator('#cv-payee').fill('E2E Payee');
      // ProjectSitePicker: first <select> is the project picker
      const projectSelect = page.locator('select').first();
      await projectSelect.selectOption({ index: 1 });
      // Expense account picker
      const acct = page.locator('#cv-account');
      if (await acct.count()) await acct.selectOption({ index: 1 });
      await page.locator('#cv-amount').fill('75000');
      await page.locator('#cv-purpose').fill('E2E voucher purpose');
      const [resp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/v1/cash-vouchers') && r.request().method() === 'POST',
          { timeout: 20_000 },
        ),
        page.getByRole('button', { name: /save draft/i }).click(),
      ]);
      expect(resp.ok()).toBeTruthy();
      const body = await resp.json().catch(() => null);
      voucherId = body?.data?.id ?? body?.id ?? '';
      expect(voucherId).toBeTruthy();
    });

    await step(e2eLog, 'data_entry cannot approve (403)', async () => {
      const de = await loginToken(request, USERS.dataEntry);
      const r = await request.post(`${API}/api/v1/cash-vouchers/${voucherId}/approve`, {
        headers: { authorization: `Bearer ${de.token}`, 'x-company-id': de.companyId, 'content-type': 'application/json' },
        data: {},
      });
      expect(r.status()).toBe(403);
    });

    await step(e2eLog, 'accountant approves voucher', async () => {
      const acc = await loginToken(request, USERS.accountant);
      const r = await request.post(`${API}/api/v1/cash-vouchers/${voucherId}/approve`, {
        headers: { authorization: `Bearer ${acc.token}`, 'x-company-id': acc.companyId, 'content-type': 'application/json' },
        data: {},
      });
      expect(r.ok()).toBeTruthy();
    });

    await step(e2eLog, 'pay voucher and verify status', async () => {
      // payVoucher posts an expense: needs a GL expense account and a cash/bank asset account.
      const accts = await apiGet(request, '/accounts?limit=200', owner.accessToken, owner.companyId);
      const list = accts.items ?? accts;
      const expenseAcct = list.find((a: any) => a.type === 'expense');
      const paidFrom = list.find((a: any) => a.type === 'asset' && ['bank', 'cash'].includes(a.subtype));
      expect(expenseAcct && paidFrom, 'seeded chart must include expense + cash/bank accounts').toBeTruthy();
      const r = await request.post(`${API}/api/v1/cash-vouchers/${voucherId}/pay`, {
        headers: { authorization: `Bearer ${owner.accessToken}`, 'x-company-id': owner.companyId, 'content-type': 'application/json' },
        data: { expenseAccountId: expenseAcct.id, paidFromAccountId: paidFrom.id, method: 'cash' },
      });
      expect(r.ok(), `pay failed: ${r.status()} ${await r.text()}`).toBeTruthy();
      const v = await apiGet(request, `/cash-vouchers/${voucherId}`, owner.accessToken, owner.companyId);
      expect((v.voucher ?? v).status).toMatch(/paid|posted/i);
    });
  });
});
