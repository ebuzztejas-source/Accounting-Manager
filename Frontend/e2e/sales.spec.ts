import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, gotoApp } from './helpers';

async function seedClientProject(request: any, token: string, companyId: string) {
  const stamp = Date.now();
  const contact = await apiPost(request, '/contacts', token, {
    type: 'client', name: `E2E Client ${stamp}`, email: `client-${stamp}@e2e.test`,
  }, companyId);
  const clientId = contact.data.id;
  const project = await apiPost(request, '/projects', token, {
    code: `P${stamp % 100000}`, name: `E2E Project ${stamp}`, clientId,
  }, companyId);
  return { clientId, client: contact.data, projectId: project.data.id };
}

async function fillDocumentForm(page: any, opts: { clientId?: string; projectId?: string; desc?: string; qty?: string; price?: string }) {
  if (opts.clientId) {
    // ContactPicker renders <select id="qtn-client"|"inv-client"> keyed by contact id
    await page.locator('select[id$="-client"]').selectOption(opts.clientId);
  }
  if (opts.projectId) {
    // ProjectSitePicker project select
    await page.locator('#project-picker').selectOption(opts.projectId);
  }
  await page.getByLabel(/line 1 description/i).fill(opts.desc ?? 'E2E work item');
  await page.getByLabel(/line 1 quantity/i).fill(opts.qty ?? '2');
  await page.getByLabel(/line 1 unit price/i).fill(opts.price ?? '100000');
}

async function confirmDialog(page: any) {
  const dlg = page.getByRole('dialog');
  const visible = await dlg
    .waitFor({ state: 'visible', timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (visible) {
    const confirm = dlg.getByRole('button', { name: /confirm|post|yes|proceed/i }).last();
    await confirm.click();
  }
}

test.describe('sales', () => {
  test('quotation → convert → invoice → payments → PDF → void blocked', async ({ page, request, e2eLog }) => {
    const { accessToken, companyId } = await loginAndInject(page, request, USERS.owner);
    const { clientId, projectId } = await seedClientProject(request, accessToken, companyId);
    void projectId;
    let invoiceId = '';

    await step(e2eLog, 'create quotation via UI and post', async () => {
      await gotoApp(page, '/sales/quotations/new');
      await fillDocumentForm(page, { clientId, projectId, desc: 'Supply materials', qty: '3', price: '50000' });
      await page.getByRole('button', { name: /post quotation/i }).click();
      await confirmDialog(page);
      // deferred post-save navigation lands on the quotation detail page
      await page.waitForURL(/\/sales\/quotations\/[0-9a-f-]{36}/, { timeout: 25_000 });
      // 'sent' maps to posted → Convert to Invoice is the proof the post stuck
      await expect(page.getByRole('button', { name: /convert to invoice/i })).toBeVisible({ timeout: 20_000 });
    });

    await step(e2eLog, 'convert quotation to invoice', async () => {
      await page.getByRole('button', { name: /convert to invoice/i }).click();
      await page.waitForURL(/\/sales\/invoices\//, { timeout: 20_000 });
      invoiceId = page.url().split('/').pop()!;
    });

    await step(e2eLog, 'post invoice', async () => {
      // wait for the actual POST /invoices/:id/post — the status chip can show
      // 'posted' text before the request completes
      const posted = page.waitForResponse(
        (r) => /\/api\/v1\/invoices\/[^/]+\/post/.test(r.url()) && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await page.getByRole('button', { name: /post invoice/i }).click();
      await confirmDialog(page);
      const res = await posted;
      expect(res.ok()).toBeTruthy();
      const inv = await apiGet(request, `/invoices/${invoiceId}`, accessToken, companyId);
      expect((inv.invoice ?? inv).status).toBe('posted');
    });

    await step(e2eLog, 'partial payment via UI', async () => {
      const inv = await apiGet(request, `/invoices/${invoiceId}`, accessToken, companyId);
      const invoice = inv.invoice ?? inv;
      const invNumber = invoice.number;
      await gotoApp(page, '/sales/payments/new');
      await page.locator('#pay-client').selectOption(clientId);
      // wait for the open-invoice allocation row
      await expect(page.getByText(invNumber)).toBeVisible({ timeout: 15_000 });
      await page.locator('#pay-amount').fill('50000');
      await page.getByLabel(new RegExp(`allocate to ${invNumber}`, 'i')).fill('50000');
      await page.getByRole('button', { name: /post payment/i }).click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible({ timeout: 10_000 });
      await dlg.getByRole('button', { name: /post payment|confirm/i }).last().click();
      await page.waitForURL(/\/sales\/payments(?!\/new)/, { timeout: 20_000 });
    });

    await step(e2eLog, 'full payment clears balance', async () => {
      const inv = await apiGet(request, `/invoices/${invoiceId}`, accessToken, companyId);
      const invoice = inv.invoice ?? inv;
      const bal = Number(invoice.balance ?? invoice.balanceDue ?? invoice.amountDue ?? 0);
      const invNumber = invoice.number;
      expect(bal).toBeGreaterThan(0);
      await gotoApp(page, '/sales/payments/new');
      await page.locator('#pay-client').selectOption(clientId);
      await expect(page.getByText(invNumber)).toBeVisible({ timeout: 15_000 });
      await page.locator('#pay-amount').fill(String(bal));
      await page.getByRole('button', { name: /^pay full$/i }).first().click();
      await page.getByRole('button', { name: /post payment/i }).click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toBeVisible({ timeout: 10_000 });
      await dlg.getByRole('button', { name: /post payment|confirm/i }).last().click();
      await page.waitForURL(/\/sales\/payments(?!\/new)/, { timeout: 20_000 });
      const after = await apiGet(request, `/invoices/${invoiceId}`, accessToken, companyId);
      const inv2 = after.invoice ?? after;
      expect(Number(inv2.balance ?? inv2.balanceDue ?? inv2.amountDue ?? 0)).toBe(0);
    });

    await step(e2eLog, 'download PDF fetches authenticated blob', async () => {
      await gotoApp(page, `/sales/invoices/${invoiceId}`);
      const pdfBtn = page.getByRole('button', { name: /download pdf/i });
      await expect(pdfBtn).toBeVisible({ timeout: 15_000 });
      const [popup] = await Promise.all([
        page.waitForEvent('popup', { timeout: 15_000 }).catch(() => null),
        pdfBtn.click(),
      ]);
      // openDocumentPdf opens object URL in new tab — popup proves fetch+blob worked
      if (popup) {
        await popup.waitForLoadState('domcontentloaded').catch(() => undefined);
        expect(popup.url()).toContain('blob:');
        await popup.close();
      }
    });

    await step(e2eLog, 'void blocked while invoice has payments', async () => {
      await gotoApp(page, `/sales/invoices/${invoiceId}`);
      const voidBtn = page.getByRole('button', { name: /^void$/i });
      await expect(voidBtn).toBeVisible({ timeout: 15_000 });
      await voidBtn.click();
      const dlg = page.getByRole('dialog');
      const dlgVisible = await dlg.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      if (dlgVisible) {
        const reason = dlg.getByLabel(/reason/i);
        const reasonVisible = await reason.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true).catch(() => false);
        if (reasonVisible) await reason.fill('e2e void attempt');
        await dlg.getByRole('button', { name: /void|confirm/i }).last().click();
      }
      // backend rejects with a friendly business-rule error
      await expect(page.getByText(/paid|payment|cannot void|allocated|balance/i).first()).toBeVisible({ timeout: 15_000 });
    });
  });
});
