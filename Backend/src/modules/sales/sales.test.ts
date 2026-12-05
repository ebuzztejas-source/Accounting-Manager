import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import type { CompanyRole } from '../auth/auth.types.js';

async function requestApp(
  app: Application,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, init);
    const body = await response.arrayBuffer();
    return new Response(body.byteLength ? body : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function app(): Application {
  return createApp();
}

function jsonRequest(
  body: unknown,
  headers: Record<string, string> = {},
  method = 'POST',
): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

async function headersFor(
  role: CompanyRole,
  userId: string,
  companyId: string,
): Promise<Record<string, string>> {
  const token = await loginAs(role, userId);
  return authHeaders(token, companyId);
}

async function createContact(companyId: string, name = 'Test Client'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name) VALUES ($1, 'client', $2) RETURNING id`,
    [companyId, `${name} ${randomUUID().slice(0, 8)}`],
  );
  return result.rows[0]!.id;
}

async function accountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND code = $2`,
    [companyId, code],
  );
  return result.rows[0]!.id;
}

interface CreatedInvoice {
  id: string;
  status: string;
  number: string;
  journalEntryId: string | null;
  amountPaid: string;
  balance: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  items: { lineSubtotal: string; lineTax: string; lineTotal: string }[];
  quotationId?: string | null;
}

async function createDraftInvoice(
  headers: Record<string, string>,
  contactId: string,
  items: unknown[],
  extra: Record<string, unknown> = {},
): Promise<CreatedInvoice> {
  const res = await requestApp(
    app(),
    '/api/v1/invoices',
    jsonRequest(
      {
        contactId,
        issueDate: '2026-03-01',
        dueDate: '2026-03-31',
        items,
        ...extra,
      },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data;
}

async function postInvoice(headers: Record<string, string>, id: string) {
  const res = await requestApp(app(), `/api/v1/invoices/${id}/post`, jsonRequest({}, headers));
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('sales feature', () => {
  it('computes document totals for 3 lines with 18% VAT matching hand calculation', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);

    const res = await requestApp(
      app(),
      '/api/v1/invoices',
      jsonRequest(
        {
          contactId,
          issueDate: '2026-03-01',
          dueDate: '2026-03-31',
          items: [
            { description: 'Materials', quantity: 2, unitPrice: '1000.00', taxRate: 18 },
            { description: 'Labour', quantity: 1, unitPrice: '500.50', taxRate: 18 },
            { description: 'Odd qty', quantity: 3, unitPrice: '33.333', taxRate: 18 },
          ],
        },
        headers,
      ),
    );
    expect(res.status).toBe(201);
    const invoice = (await res.json()).data;
    // hand calc: 2000.00/360.00, 500.50/90.09, 100.00/18.00
    expect(invoice.subtotal).toBe('2600.50');
    expect(invoice.taxTotal).toBe('468.09');
    expect(invoice.total).toBe('3068.59');
    expect(invoice.items).toHaveLength(3);
    expect(invoice.items[2].lineSubtotal).toBe('100.00'); // 99.999 rounds half-up
    expect(invoice.items[2].lineTax).toBe('18.00');
  });

  it('rounds 0.005 half-up to 0.01', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const invoice = await createDraftInvoice(headers, contactId, [
      { description: 'Tiny', quantity: 1, unitPrice: '0.005', taxRate: 0 },
    ]);
    expect(invoice.items[0]?.lineSubtotal).toBe('0.01');
    expect(invoice.items[0]?.lineTax).toBe('0.00');
    expect(invoice.total).toBe('0.01');
  });

  it('ignores client-supplied totals and recomputes from items', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const invoice = await createDraftInvoice(
      headers,
      contactId,
      [{ description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 18 }],
      { subtotal: '1.00', taxTotal: '1.00', total: '2.00' },
    );
    expect(invoice.subtotal).toBe('100.00');
    expect(invoice.taxTotal).toBe('18.00');
    expect(invoice.total).toBe('118.00');
  });

  it('converts a quotation twice and returns the same draft invoice', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);

    const quoRes = await requestApp(
      app(),
      '/api/v1/quotations',
      jsonRequest(
        {
          contactId,
          issueDate: '2026-03-01',
          validUntil: '2026-03-31',
          items: [{ description: 'Work', quantity: 2, unitPrice: '250.00', taxRate: 18 }],
        },
        headers,
      ),
    );
    expect(quoRes.status).toBe(201);
    const quotation = (await quoRes.json()).data;
    expect(quotation.number).toMatch(/^QUO-\d{4}-\d{5}$/);

    // edit only while draft
    const sent = await requestApp(app(), `/api/v1/quotations/${quotation.id}/send`, jsonRequest({}, headers));
    expect(sent.status).toBe(200);
    const patchAfterSend = await requestApp(
      app(),
      `/api/v1/quotations/${quotation.id}`,
      jsonRequest({ notes: 'changed' }, headers, 'PATCH'),
    );
    expect(patchAfterSend.status).toBe(409);

    const accepted = await requestApp(app(), `/api/v1/quotations/${quotation.id}/accept`, jsonRequest({}, headers));
    expect(accepted.status).toBe(200);

    const convert1 = await requestApp(
      app(),
      `/api/v1/quotations/${quotation.id}/convert`,
      jsonRequest({}, headers),
    );
    expect(convert1.status).toBe(201);
    const first = (await convert1.json()).data;
    expect(first.invoice.status).toBe('draft');
    expect(first.invoice.quotationId).toBe(quotation.id);
    expect(first.invoice.items ?? first.invoice).toBeTruthy();

    const convert2 = await requestApp(
      app(),
      `/api/v1/quotations/${quotation.id}/convert`,
      jsonRequest({}, headers),
    );
    const second = (await convert2.json()).data;
    expect(second.invoice.id).toBe(first.invoice.id);

    const quoAfter = await requestApp(app(), `/api/v1/quotations/${quotation.id}`, { headers });
    expect((await quoAfter.json()).data.status).toBe('converted');
  });

  it('posts an invoice with a balanced journal entry on the right accounts', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'Materials', quantity: 2, unitPrice: '1000.00', taxRate: 18 },
      { description: 'Labour', quantity: 1, unitPrice: '500.50', taxRate: 18 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);
    expect(posted.status).toBe('posted');
    expect(posted.number).toMatch(/^INV-\d{4}-\d{5}$/);
    expect(posted.journalEntryId).toBeTruthy();

    const entry = await requestApp(app(), `/api/v1/journal-entries/${posted.journalEntryId}`, {
      headers,
    });
    const detail = (await entry.json()).data;
    expect(detail.sourceType).toBe('invoice');
    const lines = detail.lines as {
      accountCode: string;
      debit: string;
      credit: string;
      contactId: string;
    }[];
    const ar = lines.find((l) => l.accountCode === '1100');
    const vat = lines.find((l) => l.accountCode === '2100');
    const sales = lines.filter((l) => l.accountCode === '4000');
    expect(ar?.debit).toBe('2950.59'); // 2360.00 + 590.59
    expect(vat?.credit).toBe('450.09'); // 360.00 + 90.09
    expect(sales.reduce((s, l) => s + Number(l.credit), 0)).toBeCloseTo(2500.5, 2);
    const totalDebit = lines.reduce((s, l) => s + Number(l.debit), 0);
    const totalCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
    expect(totalDebit).toBeCloseTo(totalCredit, 2);
    expect(lines.every((l) => l.contactId === contactId)).toBe(true);
  });

  it('applies exchange rate to ledger amounts', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const draft = await createDraftInvoice(
      headers,
      contactId,
      [{ description: 'Export', quantity: 1, unitPrice: '100.00', taxRate: 0 }],
      { currency: 'USD', exchangeRate: '2500.50' },
    );
    const posted = await postInvoice(headers, draft.id as string);
    const entry = await requestApp(app(), `/api/v1/journal-entries/${posted.journalEntryId}`, {
      headers,
    });
    const lines = (await entry.json()).data.lines as { accountCode: string; debit: string }[];
    const ar = lines.find((l) => l.accountCode === '1100');
    expect(ar?.debit).toBe('250050.00'); // 100.00 x 2500.50
  });

  it('rejects edits to posted invoices and voids with reversal', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 18 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);

    const patch = await requestApp(
      app(),
      `/api/v1/invoices/${posted.id}`,
      jsonRequest({ notes: 'nope' }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(409);

    const voidRes = await requestApp(
      app(),
      `/api/v1/invoices/${posted.id}/void`,
      jsonRequest({ reason: 'Duplicate entry' }, headers),
    );
    expect(voidRes.status).toBe(200);
    const voided = (await voidRes.json()).data;
    expect(voided.status).toBe('void');
    expect(voided.voidReason).toBe('Duplicate entry');
    expect(voided.number).toBe(posted.number); // number history preserved

    const entries = await requestApp(app(), `/api/v1/journal-entries/${posted.journalEntryId}`, {
      headers,
    });
    expect((await entries.json()).data.status).toBe('void');
    const reversals = await requestApp(
      app(),
      `/api/v1/journal-entries?sourceType=reversal&q=${posted.id}`,
      { headers },
    );
    // reversal memo contains the entry id only indirectly; check via reversedById instead
    const detail = await requestApp(app(), `/api/v1/journal-entries/${posted.journalEntryId}`, {
      headers,
    });
    expect((await detail.json()).data.reversedById).toBeTruthy();
    void reversals;
  });

  it('records partial then full payments and rejects overpayment', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'Job', quantity: 1, unitPrice: '1000.00', taxRate: 0 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);

    const pay1 = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: cash,
          date: '2026-03-10',
          amount: '400.00',
          method: 'cash',
          allocations: [{ invoiceId: posted.id, amount: '400.00' }],
        },
        headers,
      ),
    );
    expect(pay1.status).toBe(201);
    const after1 = await requestApp(app(), `/api/v1/invoices/${posted.id}`, { headers });
    const inv1 = (await after1.json()).data;
    expect(inv1.status).toBe('partially_paid');
    expect(inv1.amountPaid).toBe('400.00');
    expect(inv1.balance).toBe('600.00');

    const over = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: cash,
          date: '2026-03-11',
          amount: '700.00',
          method: 'cash',
          allocations: [{ invoiceId: posted.id, amount: '700.00' }],
        },
        headers,
      ),
    );
    expect(over.status).toBe(409);

    const pay2 = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: cash,
          date: '2026-03-12',
          amount: '600.00',
          method: 'bank',
          allocations: [{ invoiceId: posted.id, amount: '600.00' }],
        },
        headers,
      ),
    );
    expect(pay2.status).toBe(201);
    const after2 = await requestApp(app(), `/api/v1/invoices/${posted.id}`, { headers });
    const inv2 = (await after2.json()).data;
    expect(inv2.status).toBe('paid');
    expect(inv2.balance).toBe('0.00');
  });

  it('prevents two parallel payments from exceeding the invoice balance', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'Job', quantity: 1, unitPrice: '1000.00', taxRate: 0 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);

    const body = (amount: string) => ({
      contactId,
      accountId: cash,
      date: '2026-03-10',
      amount,
      method: 'cash',
      allocations: [{ invoiceId: posted.id, amount }],
    });
    const [r1, r2] = await Promise.all([
      requestApp(app(), '/api/v1/payments', jsonRequest(body('800.00'), headers)),
      requestApp(app(), '/api/v1/payments', jsonRequest(body('800.00'), headers)),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const after = await requestApp(app(), `/api/v1/invoices/${posted.id}`, { headers });
    const inv = (await after.json()).data;
    expect(inv.amountPaid).toBe('800.00');
    expect(inv.status).toBe('partially_paid');
  });

  it('returns one payment for a repeated Idempotency-Key', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'Job', quantity: 1, unitPrice: '500.00', taxRate: 0 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);
    const body = {
      contactId,
      accountId: cash,
      date: '2026-03-10',
      amount: '500.00',
      method: 'cash',
      allocations: [{ invoiceId: posted.id, amount: '500.00' }],
    };
    const idem = { ...headers, 'Idempotency-Key': `pay-${randomUUID()}` };
    const first = await requestApp(app(), '/api/v1/payments', jsonRequest(body, idem));
    const second = await requestApp(app(), '/api/v1/payments', jsonRequest(body, idem));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const p1 = (await first.json()).data;
    const p2 = (await second.json()).data;
    expect(p2.paymentId).toBe(p1.paymentId);

    const list = await requestApp(app(), '/api/v1/payments?direction=received', { headers });
    const payments = (await list.json()).data;
    expect(payments.filter((p: { id: string }) => p.id === p1.paymentId)).toHaveLength(1);
  });

  it('blocks invoice void when payments exist and voids payments cleanly', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'Job', quantity: 1, unitPrice: '800.00', taxRate: 0 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);
    const pay = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: cash,
          date: '2026-03-10',
          amount: '300.00',
          method: 'cash',
          allocations: [{ invoiceId: posted.id, amount: '300.00' }],
        },
        headers,
      ),
    );
    const paymentId = (await pay.json()).data.paymentId;

    const voidBlocked = await requestApp(
      app(),
      `/api/v1/invoices/${posted.id}/void`,
      jsonRequest({ reason: 'cancel' }, headers),
    );
    expect(voidBlocked.status).toBe(409);

    const voidPay = await requestApp(
      app(),
      `/api/v1/payments/${paymentId}/void`,
      jsonRequest({ reason: 'wrong amount' }, headers),
    );
    expect(voidPay.status).toBe(200);
    const after = await requestApp(app(), `/api/v1/invoices/${posted.id}`, { headers });
    const inv = (await after.json()).data;
    expect(inv.amountPaid).toBe('0.00');
    expect(inv.status).toBe('posted');

    const voidNow = await requestApp(
      app(),
      `/api/v1/invoices/${posted.id}/void`,
      jsonRequest({ reason: 'cancel' }, headers),
    );
    expect(voidNow.status).toBe(200);
  });

  it('enforces roles: data_entry cannot post or void', async () => {
    const company = await createTestCompany('owner');
    const deCompany = await createTestCompany('data_entry');
    const ownerHeaders = await headersFor('owner', company.userId, company.companyId);
    const deHeaders = await headersFor('data_entry', deCompany.userId, deCompany.companyId);
    const contactId = await createContact(company.companyId);
    const draft = await createDraftInvoice(ownerHeaders, contactId, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 0 },
    ]);

    // data_entry user belongs to a different company, so use same-company membership instead:
    // create a data_entry member inside `company`
    const memberId = randomUUID();
    await query(
      `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1,$2,'h','DE User')`,
      [memberId, `de-${randomUUID()}@example.test`],
    );
    await query(
      `INSERT INTO company_users (company_id, user_id, role) VALUES ($1,$2,'data_entry')`,
      [company.companyId, memberId],
    );
    const deSameHeaders = await headersFor('data_entry', memberId, company.companyId);

    const post = await requestApp(app(), `/api/v1/invoices/${draft.id}/post`, jsonRequest({}, deSameHeaders));
    expect(post.status).toBe(403);
    const voidRes = await requestApp(
      app(),
      `/api/v1/invoices/${draft.id}/void`,
      jsonRequest({ reason: 'x' }, deSameHeaders),
    );
    expect(voidRes.status).toBe(403);
    const payPost = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: await accountIdByCode(company.companyId, '1010'),
          date: '2026-03-10',
          amount: '10.00',
          method: 'cash',
          allocations: [{ invoiceId: draft.id, amount: '10.00' }],
        },
        deSameHeaders,
      ),
    );
    expect(payPost.status).toBe(403);
    void deHeaders;
    void deCompany;
  });

  it('rejects due date before issue date and validates bodies', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);

    const badDue = await requestApp(
      app(),
      '/api/v1/invoices',
      jsonRequest(
        {
          contactId,
          issueDate: '2026-03-10',
          dueDate: '2026-03-01',
          items: [{ description: 'X', quantity: 1, unitPrice: '10.00' }],
        },
        headers,
      ),
    );
    expect(badDue.status).toBe(400);

    const noItems = await requestApp(
      app(),
      '/api/v1/invoices',
      jsonRequest(
        { contactId, issueDate: '2026-03-01', dueDate: '2026-03-31', items: [] },
        headers,
      ),
    );
    expect(noItems.status).toBe(400);

    const noAuth = await requestApp(
      app(),
      '/api/v1/invoices',
      jsonRequest({ contactId, issueDate: '2026-03-01', dueDate: '2026-03-31', items: [{}] }),
    );
    expect(noAuth.status).toBe(401);

    const foreign = await requestApp(app(), `/api/v1/invoices/${randomUUID()}`, { headers });
    expect(foreign.status).toBe(404);
  });

  it('rejects a payment allocating to another company invoice', async () => {
    const companyA = await createTestCompany('owner');
    const companyB = await createTestCompany('owner');
    const headersA = await headersFor('owner', companyA.userId, companyA.companyId);
    const contactA = await createContact(companyA.companyId);
    const contactB = await createContact(companyB.companyId);
    const headersB = await headersFor('owner', companyB.userId, companyB.companyId);
    const draftB = await createDraftInvoice(headersB, contactB, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 0 },
    ]);
    const postedB = await postInvoice(headersB, draftB.id as string);

    const res = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId: contactA,
          accountId: await accountIdByCode(companyA.companyId, '1010'),
          date: '2026-03-10',
          amount: '50.00',
          method: 'cash',
          allocations: [{ invoiceId: postedB.id, amount: '50.00' }],
        },
        headersA,
      ),
    );
    expect(res.status).toBe(404);
  });

  it('rejects allocations that do not sum to the payment amount', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId);
    const draft = await createDraftInvoice(headers, contactId, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 0 },
    ]);
    const posted = await postInvoice(headers, draft.id as string);
    const res = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          contactId,
          accountId: await accountIdByCode(company.companyId, '1010'),
          date: '2026-03-10',
          amount: '60.00',
          method: 'cash',
          allocations: [{ invoiceId: posted.id, amount: '50.00' }],
        },
        headers,
      ),
    );
    expect(res.status).toBe(400);
  });
});
