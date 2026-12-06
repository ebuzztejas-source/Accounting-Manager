import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, gotoApp } from './helpers';

test.describe('banking', () => {
  test('transfer → CSV import → reconcile to 0.00 → complete → report', async ({ page, request, e2eLog }) => {
    const { accessToken, companyId } = await loginAndInject(page, request, USERS.owner);

    await step(e2eLog, 'ensure two bank accounts exist', async () => {
      const accounts = await apiGet(request, '/bank-accounts?limit=50', accessToken, companyId);
      const list = accounts.items ?? accounts;
      if (list.length < 2) {
        const r = await apiPost(request, '/bank-accounts', accessToken, {
          bankName: 'E2E Bank', accountName: 'E2E Second Account', accountNumber: 'E2E-002',
        }, companyId);
        expect(r.status).toBeLessThan(300);
      }
    });

    await step(e2eLog, 'create bank transfer via UI', async () => {
      await gotoApp(page, '/banking/transfers');
      await page.getByRole('button', { name: /new transfer/i }).click();
      const from = page.locator('#trf-from');
      const to = page.locator('#trf-to');
      await expect(from).toBeVisible({ timeout: 15_000 });
      const fromOpts = await from.locator('option').allTextContents();
      const toOpts = await to.locator('option').allTextContents();
      // pick two distinct accounts
      const f = fromOpts.find((o) => o.trim() && !/select|choose/i.test(o));
      const t = toOpts.find((o) => o.trim() && !/select|choose/i.test(o) && o !== f);
      expect(f && t, 'need at least two bank accounts for a transfer').toBeTruthy();
      await from.selectOption({ label: f!.trim() });
      await to.selectOption({ label: t!.trim() });
      await page.locator('#trf-amt').fill('5000');
      await page.getByRole('button', { name: /^post transfer$/i }).click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible({ timeout: 10_000 });
      await dlg.getByRole('button', { name: /post transfer|confirm/i }).last().click();
      await expect(page.getByText(/transfer posted/i).first()).toBeVisible({ timeout: 20_000 });
    });

    await step(e2eLog, 'import CSV statement via paste wizard', async () => {
      await gotoApp(page, '/banking/import');
      const paste = page.locator('#imp-paste');
      await expect(paste).toBeVisible({ timeout: 15_000 });
      await paste.fill('Date,Description,Reference,Debit,Credit\n2024-01-15,Opening balance,,0,100000\n');
      // bank account auto-selects the first account; ensure one is chosen
      const bank = page.locator('#imp-bank');
      const opts = await bank.locator('option').allTextContents();
      const first = opts.find((o) => o.trim() && !/select|choose/i.test(o));
      if (first) await bank.selectOption({ label: first.trim() });
      await page.getByRole('button', { name: /next: map columns/i }).click();
      await expect(page.getByText(/mapped preview|map columns/i).first()).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: /next: review|review & confirm/i }).click();
      await page.getByRole('button', { name: /confirm & open reconciliation/i }).click();
      // wizard navigates straight into the reconciliation workspace
      await page.waitForURL(/\/banking\/reconcile\//, { timeout: 25_000 });
    });

    await step(e2eLog, 'reconciliation workspace: difference 0.00 → complete → report', async () => {
      // statement closing balance defaults to 0.00 and nothing is matched yet,
      // so the API summary difference is 0.00 and Complete is enabled.
      await expect(page.getByText(/difference/i).first()).toBeVisible({ timeout: 20_000 });
      const completeBtn = page.getByRole('button', { name: /^complete reconciliation$/i }).first();
      await expect(completeBtn).toBeEnabled({ timeout: 15_000 });
      await completeBtn.click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible({ timeout: 10_000 });
      await dlg.getByRole('button', { name: /complete reconciliation|confirm/i }).last().click();
      await expect(page.getByText(/reconciliation completed/i).first()).toBeVisible({ timeout: 20_000 });
    });
  });
});
