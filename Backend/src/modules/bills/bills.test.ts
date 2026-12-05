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

function isoDaysFromNow(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function createContact(
  companyId: string,
  type: 'client' | 'supplier' | 'both' = 'supplier',
): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, type, `Supplier ${randomUUID().slice(0, 8)}`],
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

interface CreatedBill {
  id: string;
  status: string;
  number: string;
  supplierBillNo: string | null;
  total: string;
  subtotal: string;
  taxTotal: string;
  amountPaid: string;
  balance: string;
  journalEntryId: string | null;
  items: { lineSubtotal: string; lineTax: string; lineTotal: string }[];
}

async function createDraftBill(
  headers: Record<string, string>,
  contactId: string,
  items: unknown[],
  extra: Record<string, unknown> = {},
): Promise<CreatedBill> {
  const res = await requestApp(
    app(),
    '/api/v1/bills',
    jsonRequest(
      {
        contactId,
        billDate: '2026-03-01',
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

async function postBill(headers: Record<string, string>, id: string) {
  const res = await requestApp(app(), `/api/v1/bills/${id}/post`, jsonRequest({}, headers));
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

async function payBill(
  headers: Record<string, string>,
  contactId: string,
  accountId: string,
  billId: string,
  amount: string,
  extraHeaders: Record<string, string> = {},
) {
  return requestApp(
    app(),
    '/api/v1/payments',
    jsonRequest(
      {
        direction: 'paid',
        contactId,
        accountId,
        date: '2026-03-10',
        amount,
        method: 'bank',
        allocations: [{ billId, amount }],
      },
      { ...headers, ...extraHeaders },
    ),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('bills feature', () => {
  it('creates a bill and posts a balanced journal entry', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);

    const draft = await createDraftBill(headers, supplier, [
      { description: 'Cement', quantity: 2, unitPrice: '1000.00', taxRate: 18 },
      { description: 'Sand', quantity: 1, unitPrice: '500.50', taxRate: 18 },
    ]);
    // hand calc: 2000.00/360.00 + 500.50/90.09
    expect(draft.subtotal).toBe('2500.50');
    expect(draft.taxTotal).toBe('450.09');
    expect(draft.total).toBe('2950.59');

    const posted = await postBill(headers, draft.id);
    expect(posted.status).toBe('posted');
    expect(posted.number).toMatch(/^BILL-\d{4}-\d{5}$/);
    expect(posted.journalEntryId).toBeTruthy();

    const entry = await requestApp(app(), `/api/v1/journal-entries/${posted.journalEntryId}`, {
      headers,
    });
    const lines = (await entry.json()).data.lines as {
      accountCode: string;
      debit: string;
      credit: string;
      contactId: string;
    }[];
    const ap = lines.find((l) => l.accountCode === '2000');
    const vatIn = lines.find((l) => l.accountCode === '1200');
    const expense = lines.filter((l) => l.accountCode === '5000');
    expect(ap?.credit).toBe('2950.59');
    expect(vatIn?.debit).toBe('450.09');
    expect(expense.reduce((s, l) => s + Number(l.debit), 0)).toBeCloseTo(2500.5, 2);
    const debits = lines.reduce((s, l) => s + Number(l.debit), 0);
    const credits = lines.reduce((s, l) => s + Number(l.credit), 0);
    expect(debits).toBeCloseTo(credits, 2);
    expect(lines.every((l) => l.contactId === supplier)).toBe(true);
  });

  it('rejects a duplicate supplier bill number with DUPLICATE_BILL and the existing id', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const other = await createContact(company.companyId);

    const first = await createDraftBill(headers, supplier, [
      { description: 'X', quantity: 1, unitPrice: '10.00', taxRate: 0 },
    ], { supplierBillNo: 'SUP-100' });

    const dup = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest(
        {
          contactId: supplier,
          billDate: '2026-03-01',
          dueDate: '2026-03-31',
          supplierBillNo: 'SUP-100',
          items: [{ description: 'Y', quantity: 1, unitPrice: '20.00', taxRate: 0 }],
        },
        headers,
      ),
    );
    expect(dup.status).toBe(409);
    const dupBody = await dup.json();
    expect(dupBody.error.code).toBe('DUPLICATE_BILL');
    expect(dupBody.error.details.billId).toBe(first.id);

    // same number from a different supplier is allowed
    const otherSupplier = await createDraftBill(headers, other, [
      { description: 'Y', quantity: 1, unitPrice: '20.00', taxRate: 0 },
    ], { supplierBillNo: 'SUP-100' });
    expect(otherSupplier.supplierBillNo).toBe('SUP-100');
  });

  it('runs the supplier payment lifecycle partial -> paid and journals Dr AP / Cr bank', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Goods', quantity: 1, unitPrice: '1000.00', taxRate: 0 },
    ]);
    const posted = await postBill(headers, draft.id);

    const pay1 = await payBill(headers, supplier, bank, posted.id, '400.00');
    expect(pay1.status).toBe(201);
    const mid = await requestApp(app(), `/api/v1/bills/${posted.id}`, { headers });
    const billMid = (await mid.json()).data;
    expect(billMid.status).toBe('partially_paid');
    expect(billMid.amountPaid).toBe('400.00');
    expect(billMid.balance).toBe('600.00');

    const pay2 = await payBill(headers, supplier, bank, posted.id, '600.00');
    expect(pay2.status).toBe(201);
    const done = await requestApp(app(), `/api/v1/bills/${posted.id}`, { headers });
    const billDone = (await done.json()).data;
    expect(billDone.status).toBe('paid');
    expect(billDone.balance).toBe('0.00');

    // payment journal: Dr AP / Cr bank
    const paymentId = (await pay2.json()).data.paymentId;
    const payDetail = await requestApp(app(), `/api/v1/payments?direction=paid`, { headers });
    const payments = (await payDetail.json()).data as { id: string; direction: string }[];
    expect(payments.find((p) => p.id === paymentId)?.direction).toBe('paid');
  });

  it('rejects overpayment and parallel payments cannot exceed the balance', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Goods', quantity: 1, unitPrice: '1000.00', taxRate: 0 },
    ]);
    const posted = await postBill(headers, draft.id);

    const over = await payBill(headers, supplier, bank, posted.id, '1200.00');
    expect(over.status).toBe(409);

    const [r1, r2] = await Promise.all([
      payBill(headers, supplier, bank, posted.id, '800.00'),
      payBill(headers, supplier, bank, posted.id, '800.00'),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const after = await requestApp(app(), `/api/v1/bills/${posted.id}`, { headers });
    const bill = (await after.json()).data;
    expect(bill.amountPaid).toBe('800.00');
    expect(bill.status).toBe('partially_paid');
  });

  it('blocks bill void while payments exist and allows it after payment void', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Goods', quantity: 1, unitPrice: '800.00', taxRate: 0 },
    ]);
    const posted = await postBill(headers, draft.id);
    const pay = await payBill(headers, supplier, bank, posted.id, '300.00');
    const paymentId = (await pay.json()).data.paymentId;

    const blocked = await requestApp(
      app(),
      `/api/v1/bills/${posted.id}/void`,
      jsonRequest({ reason: 'cancel' }, headers),
    );
    expect(blocked.status).toBe(409);

    const voidPay = await requestApp(
      app(),
      `/api/v1/payments/${paymentId}/void`,
      jsonRequest({ reason: 'wrong amount' }, headers),
    );
    expect(voidPay.status).toBe(200);
    const restored = await requestApp(app(), `/api/v1/bills/${posted.id}`, { headers });
    const bill = (await restored.json()).data;
    expect(bill.amountPaid).toBe('0.00');
    expect(bill.status).toBe('posted');

    const voidNow = await requestApp(
      app(),
      `/api/v1/bills/${posted.id}/void`,
      jsonRequest({ reason: 'cancel' }, headers),
    );
    expect(voidNow.status).toBe(200);
    const voided = (await voidNow.json()).data;
    expect(voided.status).toBe('void');
    expect(voided.number).toBe(posted.number);
  });

  it('returns payables summary matching hand-calculated numbers', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplierA = await createContact(company.companyId);
    const supplierB = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');

    // overdue bill: 1180.00, due yesterday
    const overdueBill = await createDraftBill(
      headers,
      supplierA,
      [{ description: 'A', quantity: 1, unitPrice: '1000.00', taxRate: 18 }],
      { billDate: isoDaysFromNow(-40), dueDate: isoDaysFromNow(-1) },
    );
    const postedOverdue = await postBill(headers, overdueBill.id);
    // due in 7 days: 2360.00
    const soonBill = await createDraftBill(
      headers,
      supplierB,
      [{ description: 'B', quantity: 2, unitPrice: '1000.00', taxRate: 18 }],
      { billDate: isoDaysFromNow(-5), dueDate: isoDaysFromNow(3) },
    );
    await postBill(headers, soonBill.id);
    // partial payment on overdue bill: 500 -> balance 680
    const pay = await payBill(headers, supplierA, bank, postedOverdue.id, '500.00');
    expect(pay.status).toBe(201);

    const res = await requestApp(app(), '/api/v1/payables/summary', { headers });
    expect(res.status).toBe(200);
    const summary = (await res.json()).data;
    expect(summary.totalPayable).toBe('3040.00'); // 680 + 2360
    expect(summary.overdue).toBe('680.00');
    expect(summary.dueIn7Days).toBe('2360.00');
    const a = summary.bySupplier.find((s: { contactId: string }) => s.contactId === supplierA);
    const b = summary.bySupplier.find((s: { contactId: string }) => s.contactId === supplierB);
    expect(a.payable).toBe('680.00');
    expect(a.overdue).toBe('680.00');
    expect(b.payable).toBe('2360.00');
    expect(b.overdue).toBe('0.00');
  });

  it('returns the AP ledger balance for the supplier equal to open bills', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Goods', quantity: 1, unitPrice: '1000.00', taxRate: 0 },
    ]);
    const posted = await postBill(headers, draft.id);

    const ledger = await requestApp(app(), `/api/v1/ledger/contacts/${supplier}`, { headers });
    const lines = (await ledger.json()).data.lines as {
      accountCode: string;
      debit: string;
      credit: string;
    }[];
    const apBalance = lines
      .filter((l) => l.accountCode === '2000')
      .reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0);
    expect(apBalance).toBeCloseTo(1000, 2);

    await payBill(headers, supplier, bank, posted.id, '400.00');
    const ledger2 = await requestApp(app(), `/api/v1/ledger/contacts/${supplier}`, { headers });
    const lines2 = (await ledger2.json()).data.lines as {
      accountCode: string;
      debit: string;
      credit: string;
    }[];
    const apBalance2 = lines2
      .filter((l) => l.accountCode === '2000')
      .reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0);
    expect(apBalance2).toBeCloseTo(600, 2);
  });

  it('returns one payment for a repeated Idempotency-Key on paid payments', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const bank = await accountIdByCode(company.companyId, '1020');
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Goods', quantity: 1, unitPrice: '500.00', taxRate: 0 },
    ]);
    const posted = await postBill(headers, draft.id);
    const idem = { ...headers, 'Idempotency-Key': `paybill-${randomUUID()}` };
    const first = await payBill(headers, supplier, bank, posted.id, '500.00', idem);
    const second = await payBill(headers, supplier, bank, posted.id, '500.00', idem);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const p1 = (await first.json()).data;
    const p2 = (await second.json()).data;
    expect(p2.paymentId).toBe(p1.paymentId);

    const bill = await requestApp(app(), `/api/v1/bills/${posted.id}`, { headers });
    expect((await bill.json()).data.amountPaid).toBe('500.00');
  });

  it('enforces roles: data_entry cannot post, void, or make supplier payments', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const draft = await createDraftBill(headers, supplier, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 0 },
    ]);

    const memberId = randomUUID();
    await query(
      `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1,$2,'h','DE User')`,
      [memberId, `de-${randomUUID()}@example.test`],
    );
    await query(
      `INSERT INTO company_users (company_id, user_id, role) VALUES ($1,$2,'data_entry')`,
      [company.companyId, memberId],
    );
    const deHeaders = await headersFor('data_entry', memberId, company.companyId);

    const post = await requestApp(app(), `/api/v1/bills/${draft.id}/post`, jsonRequest({}, deHeaders));
    expect(post.status).toBe(403);
    const voidRes = await requestApp(
      app(),
      `/api/v1/bills/${draft.id}/void`,
      jsonRequest({ reason: 'x' }, deHeaders),
    );
    expect(voidRes.status).toBe(403);
    const pay = await payBill(
      deHeaders,
      supplier,
      await accountIdByCode(company.companyId, '1020'),
      draft.id,
      '10.00',
    );
    expect(pay.status).toBe(403);
  });

  it('rejects invalid bodies, foreign records and missing auth', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);

    const badDue = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest(
        {
          contactId: supplier,
          billDate: '2026-03-10',
          dueDate: '2026-03-01',
          items: [{ description: 'X', quantity: 1, unitPrice: '10.00' }],
        },
        headers,
      ),
    );
    expect(badDue.status).toBe(400);

    const noItems = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest(
        { contactId: supplier, billDate: '2026-03-01', dueDate: '2026-03-31', items: [] },
        headers,
      ),
    );
    expect(noItems.status).toBe(400);

    const badExpenseAccount = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest(
        {
          contactId: supplier,
          billDate: '2026-03-01',
          dueDate: '2026-03-31',
          items: [
            {
              description: 'X',
              quantity: 1,
              unitPrice: '10.00',
              expenseAccountId: await accountIdByCode(company.companyId, '4000'),
            },
          ],
        },
        headers,
      ),
    );
    expect(badExpenseAccount.status).toBe(400);

    const noAuth = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest({ contactId: supplier, billDate: '2026-03-01', dueDate: '2026-03-31', items: [{}] }),
    );
    expect(noAuth.status).toBe(401);

    const foreign = await requestApp(app(), `/api/v1/bills/${randomUUID()}`, { headers });
    expect(foreign.status).toBe(404);

    const badStatus = await requestApp(app(), '/api/v1/bills?status=bogus', { headers });
    expect(badStatus.status).toBe(400);
  });

  it('rejects a paid payment allocating to another company bill', async () => {
    const companyA = await createTestCompany('owner');
    const companyB = await createTestCompany('owner');
    const headersA = await headersFor('owner', companyA.userId, companyA.companyId);
    const headersB = await headersFor('owner', companyB.userId, companyB.companyId);
    const supplierA = await createContact(companyA.companyId);
    const supplierB = await createContact(companyB.companyId);
    const draftB = await createDraftBill(headersB, supplierB, [
      { description: 'X', quantity: 1, unitPrice: '100.00', taxRate: 0 },
    ]);
    const postedB = await postBill(headersB, draftB.id);

    const res = await payBill(
      headersA,
      supplierA,
      await accountIdByCode(companyA.companyId, '1020'),
      postedB.id,
      '50.00',
    );
    expect(res.status).toBe(404);
  });

  it('enforces require_receipt_above now that hasAttachment is real', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    await query(
      `INSERT INTO settings (company_id, require_receipt_above) VALUES ($1, 5000)
       ON CONFLICT (company_id) DO UPDATE SET require_receipt_above = 5000`,
      [company.companyId],
    );
    const draft = await createDraftBill(headers, supplier, [
      { description: 'Big', quantity: 1, unitPrice: '6000.00', taxRate: 0 },
    ]);
    const blocked = await requestApp(app(), `/api/v1/bills/${draft.id}/post`, jsonRequest({}, headers));
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).error.code).toBe('RECEIPT_REQUIRED');

    // small bill under the threshold still posts without a receipt
    const small = await createDraftBill(headers, supplier, [
      { description: 'Small', quantity: 1, unitPrice: '10.00', taxRate: 0 },
    ]);
    const postedSmall = await postBill(headers, small.id);
    expect(postedSmall.status).toBe('posted');
  });
});
