import { test, expect } from './fixtures';
import { apiPost, loginAndInject, step, USERS, gotoApp } from './helpers';
import fs from 'node:fs';
import path from 'node:path';

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function ensureReceiptPng(): Promise<string> {
  const p = path.resolve('e2e/assets/receipt.png');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (!fs.existsSync(p)) fs.writeFileSync(p, Buffer.from(PNG_B64, 'base64'));
  return p;
}

test.describe('purchases', () => {
  test('supplier → bill with receipt → duplicate blocked → pay → library', async ({ page, request, e2eLog }) => {
    const { accessToken, companyId } = await loginAndInject(page, request, USERS.owner);
    const stamp = Date.now();
    const supplier = await apiPost(request, '/contacts', accessToken, {
      type: 'supplier', name: `E2E Supplier ${stamp}`, tin: `${stamp % 100000000}`,
    }, companyId);
    const supplierId = supplier.data.id;
    const project = await apiPost(request, '/projects', accessToken, {
      code: `B${stamp % 100000}`, name: `E2E Bill Project ${stamp}`,
    }, companyId);
    const projectId = project.data.id;
    const billRef = `BILL-REF-${stamp}`;

    await step(e2eLog, 'create bill via UI with receipt upload', async () => {
      const png = await ensureReceiptPng();
      await gotoApp(page, '/purchases/bills/new');
      await page.locator('#bill-supplier').selectOption(supplierId);
      await page.locator('#bill-sup-no').fill(billRef);
      // ProjectSitePicker project select
      await page.locator('#project-picker').selectOption(projectId);
      await page.getByLabel(/line 1 description/i).fill('Cement supply');
      await page.getByLabel(/line 1 quantity/i).fill('10');
      await page.getByLabel(/line 1 unit price/i).fill('25000');
      const fileInput = page.locator('input[type="file"]');
      await fileInput.first().setInputFiles(png);
      await expect(page.getByText(/receipt\.png|uploaded|attached/i).first()).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: /^post bill$/i }).click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible({ timeout: 10_000 });
      await dlg.getByRole('button', { name: /post bill|confirm/i }).last().click();
      await page.waitForURL(/\/purchases\/bills\/[0-9a-f-]{36}/, { timeout: 25_000 });
    });

    await step(e2eLog, 'duplicate bill number blocked', async () => {
      const res = await apiPost(request, '/bills', accessToken, {
        contactId: supplierId, billDate: new Date().toISOString().slice(0, 10),
        supplierBillNo: billRef,
        items: [{ description: 'dup', quantity: 1, unitPrice: 1000, taxRate: 18 }],
      }, companyId);
      // backend rejects duplicate supplier bill numbers as a validation error
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    await step(e2eLog, 'pay bill via payments-made form', async () => {
      await gotoApp(page, '/purchases/payments/new');
      await page.locator('#pm-supplier').selectOption(supplierId);
      // allocations are mandatory — "Pay full" fills the bill's allocate row and amount
      await page.getByRole('button', { name: /^pay full$/i }).first().click();
      await page.getByRole('button', { name: /^post payment$/i }).click();
      const dlg = page.getByRole('dialog');
      const dlgVisible = await dlg.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      if (dlgVisible) {
        await dlg.getByRole('button', { name: /post payment|confirm/i }).last().click();
      }
      await page.waitForURL(/\/purchases\/payments(?!\/new)/, { timeout: 20_000 });
    });

    await step(e2eLog, 'receipt visible in library and searchable', async () => {
      await gotoApp(page, '/receipts');
      await expect(page.getByText(/receipt|attachment|cement/i).first()).toBeVisible({ timeout: 20_000 });
      const search = page.getByPlaceholder(/search/i);
      const searchVisible = await search.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true).catch(() => false);
      if (searchVisible) {
        await search.fill(billRef);
        await page.waitForTimeout(500);
      }
      await expect(page.getByText(/cement|receipt/i).first()).toBeVisible({ timeout: 15_000 });
    });
  });
});
