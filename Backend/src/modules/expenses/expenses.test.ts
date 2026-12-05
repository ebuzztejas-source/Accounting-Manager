import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { getStorage, MemoryStorage } from '../../lib/storage.js';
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

async function createContact(companyId: string, type = 'supplier'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, type, `Party ${randomUUID().slice(0, 8)}`],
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

async function createProject(companyId: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, `PRJ-${randomUUID().slice(0, 8)}`, 'Test Project'],
  );
  return result.rows[0]!.id;
}

interface AttachmentRow {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: string;
  checksum: string | null;
  createdAt: unknown;
}

async function presignAndConfirm(
  headers: Record<string, string>,
  entityType: string,
  entityId: string,
  mimeType = 'application/pdf',
  sizeBytes = 128,
  fileName = 'receipt.pdf',
  upload = true,
): Promise<{ attachment: AttachmentRow; storageKey: string }> {
  const pre = await requestApp(
    app(),
    '/api/v1/attachments/presign',
    jsonRequest({ entityType, entityId, fileName, mimeType, sizeBytes }, headers),
  );
  expect(pre.status).toBe(201);
  const { storageKey } = (await pre.json()).data;
  if (upload) {
    await (getStorage() as MemoryStorage).put(storageKey, Buffer.alloc(sizeBytes, 1), mimeType);
  }
  const confirm = await requestApp(
    app(),
    '/api/v1/attachments/confirm',
    jsonRequest({ storageKey, checksum: 'abc123' }, headers),
  );
  expect(confirm.status).toBe(201);
  return { attachment: (await confirm.json()).data as AttachmentRow, storageKey };
}

interface ExpenseRow {
  id: string;
  status: string;
  total: string;
  number: string;
  journalEntryId: string | null;
  payeeName?: string | null;
}

interface VoucherRow {
  id: string;
  voucherNo: string;
  status: string;
  expenseId: string | null;
}

async function createExpense(
  headers: Record<string, string>,
  companyId: string,
  extra: Record<string, unknown> = {},
): Promise<ExpenseRow> {
  const res = await requestApp(
    app(),
    '/api/v1/expenses',
    jsonRequest(
      {
        date: '2026-03-05',
        payeeName: 'Fuel Station',
        amount: '1000.00',
        taxAmount: '180.00',
        expenseAccountId: await accountIdByCode(companyId, '5000'),
        paidFromAccountId: await accountIdByCode(companyId, '1010'),
        method: 'cash',
        ...extra,
      },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data as ExpenseRow;
}

async function createVoucher(
  headers: Record<string, string>,
  extra: Record<string, unknown> = {},
): Promise<VoucherRow> {
  const res = await requestApp(
    app(),
    '/api/v1/cash-vouchers',
    jsonRequest(
      {
        date: '2026-03-06',
        payeeName: 'Site Supplies Ltd',
        purpose: 'Stationery and sundries',
        amount: '2500.00',
        ...extra,
      },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data as VoucherRow;
}

async function approveVoucher(headers: Record<string, string>, id: string) {
  const res = await requestApp(app(), `/api/v1/cash-vouchers/${id}/approve`, jsonRequest({}, headers));
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

async function payVoucherBody(
  headers: Record<string, string>,
  companyId: string,
  voucherId: string,
  extra: Record<string, unknown> = {},
) {
  return requestApp(
    app(),
    `/api/v1/cash-vouchers/${voucherId}/pay`,
    jsonRequest(
      {
        expenseAccountId: await accountIdByCode(companyId, '5000'),
        paidFromAccountId: await accountIdByCode(companyId, '1020'),
        method: 'bank',
        ...extra,
      },
      headers,
    ),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('expenses feature', () => {
  it('rejects presign with wrong mime and oversize', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId);

    const badMime = await requestApp(
      app(),
      '/api/v1/attachments/presign',
      jsonRequest(
        { entityType: 'expense', entityId: expense.id, fileName: 'x.exe', mimeType: 'application/x-msdownload', sizeBytes: 10 },
        headers,
      ),
    );
    expect(badMime.status).toBe(400);

    const tooBig = await requestApp(
      app(),
      '/api/v1/attachments/presign',
      jsonRequest(
        { entityType: 'expense', entityId: expense.id, fileName: 'x.pdf', mimeType: 'application/pdf', sizeBytes: 11 * 1024 * 1024 },
        headers,
      ),
    );
    expect(tooBig.status).toBe(400);

    const badEntity = await requestApp(
      app(),
      '/api/v1/attachments/presign',
      jsonRequest(
        { entityType: 'expense', entityId: randomUUID(), fileName: 'x.pdf', mimeType: 'application/pdf', sizeBytes: 10 },
        headers,
      ),
    );
    expect(badEntity.status).toBe(404);
  });

  it('confirm fails when the object is missing and succeeds after upload', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId);

    const pre = await requestApp(
      app(),
      '/api/v1/attachments/presign',
      jsonRequest(
        { entityType: 'expense', entityId: expense.id, fileName: 'r.pdf', mimeType: 'application/pdf', sizeBytes: 64 },
        headers,
      ),
    );
    const { storageKey } = (await pre.json()).data;

    const missing = await requestApp(
      app(),
      '/api/v1/attachments/confirm',
      jsonRequest({ storageKey, checksum: 'x' }, headers),
    );
    expect(missing.status).toBe(404);

    const { attachment } = await presignAndConfirm(headers, 'expense', expense.id);
    expect(attachment.entityType).toBe('expense');
    expect(attachment.entityId).toBe(expense.id);

    const list = await requestApp(
      app(),
      `/api/v1/attachments?entityType=expense&entityId=${expense.id}`,
      { headers },
    );
    const rows = (await list.json()).data as { id: string }[];
    expect(rows.some((r) => r.id === attachment.id)).toBe(true);
  });

  it('creates a download URL and writes a view_receipt audit row', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId);
    const { attachment } = await presignAndConfirm(headers, 'expense', expense.id);

    const res = await requestApp(app(), `/api/v1/attachments/${attachment.id}/url`, { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()).data;
    expect(body.url).toContain('memory://get/');
    expect(body.expiresIn).toBe(300);

    const audit = await query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE action = 'view_receipt' AND entity_id = $1 AND company_id = $2`,
      [attachment.id, company.companyId],
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);
  });

  it('posts an expense with a balanced journal and voids it', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId);
    expect(expense.status).toBe('draft');
    expect(expense.total).toBe('1180.00');

    const posted = await requestApp(app(), `/api/v1/expenses/${expense.id}/post`, jsonRequest({}, headers));
    expect(posted.status).toBe(200);
    const postedExpense = (await posted.json()).data;
    expect(postedExpense.status).toBe('posted');
    expect(postedExpense.number).toMatch(/^EXP-\d{4}-\d{5}$/);

    const entry = await requestApp(app(), `/api/v1/journal-entries/${postedExpense.journalEntryId}`, { headers });
    const lines = (await entry.json()).data.lines as { accountCode: string; debit: string; credit: string }[];
    const expenseLine = lines.find((l) => l.accountCode === '5000');
    const vatLine = lines.find((l) => l.accountCode === '1200');
    const cashLine = lines.find((l) => l.accountCode === '1010');
    expect(expenseLine?.debit).toBe('1000.00');
    expect(vatLine?.debit).toBe('180.00');
    expect(cashLine?.credit).toBe('1180.00');
    const debits = lines.reduce((s, l) => s + Number(l.debit), 0);
    const credits = lines.reduce((s, l) => s + Number(l.credit), 0);
    expect(debits).toBeCloseTo(credits, 2);

    const patch = await requestApp(
      app(),
      `/api/v1/expenses/${expense.id}`,
      jsonRequest({ amount: '5.00' }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(409);

    const voidRes = await requestApp(
      app(),
      `/api/v1/expenses/${expense.id}/void`,
      jsonRequest({ reason: 'duplicate' }, headers),
    );
    expect(voidRes.status).toBe(200);
    expect((await voidRes.json()).data.status).toBe('void');
  });

  it('creates a posted expense directly via status=posted', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId, { status: 'posted' });
    expect(expense.status).toBe('posted');
    expect(expense.number).toMatch(/^EXP-\d{4}-\d{5}$/);
  });

  it('enforces the voucher lifecycle: approve then pay creates one posted expense', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const voucher = await createVoucher(headers);
    expect(voucher.voucherNo).toMatch(/^CV-\d{4}-\d{5}$/);
    expect(voucher.status).toBe('draft');

    // cannot pay before approval
    const early = await payVoucherBody(headers, company.companyId, voucher.id);
    expect(early.status).toBe(409);

    await approveVoucher(headers, voucher.id);
    const paid = await payVoucherBody(headers, company.companyId, voucher.id);
    expect(paid.status).toBe(200);
    const paidVoucher = (await paid.json()).data;
    expect(paidVoucher.status).toBe('paid');
    expect(paidVoucher.expenseId).toBeTruthy();

    const expense = await requestApp(app(), `/api/v1/expenses/${paidVoucher.expenseId}`, { headers });
    const exp = (await expense.json()).data;
    expect(exp.status).toBe('posted');
    expect(exp.payeeName).toBe('Site Supplies Ltd');
    expect(exp.total).toBe('2500.00');
    expect(exp.journalEntryId).toBeTruthy();

    const entry = await requestApp(app(), `/api/v1/journal-entries/${exp.journalEntryId}`, { headers });
    const lines = (await entry.json()).data.lines as { debit: string; credit: string }[];
    expect(lines.reduce((s, l) => s + Number(l.debit), 0)).toBeCloseTo(
      lines.reduce((s, l) => s + Number(l.credit), 0),
      2,
    );

    // paying twice is blocked
    const again = await payVoucherBody(headers, company.companyId, voucher.id);
    expect(again.status).toBe(409);

    // void after pay is blocked too
    const voidRes = await requestApp(
      app(),
      `/api/v1/cash-vouchers/${voucher.id}/void`,
      jsonRequest({}, headers),
    );
    expect(voidRes.status).toBe(409);
  });

  it('serializes parallel voucher payments so only one succeeds', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const voucher = await createVoucher(headers);
    await approveVoucher(headers, voucher.id);
    const [r1, r2] = await Promise.all([
      payVoucherBody(headers, company.companyId, voucher.id),
      payVoucherBody(headers, company.companyId, voucher.id),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });

  it('blocks posting above require_receipt_above until a receipt is attached', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await query(
      `INSERT INTO settings (company_id, require_receipt_above) VALUES ($1, 1000)
       ON CONFLICT (company_id) DO UPDATE SET require_receipt_above = 1000`,
      [company.companyId],
    );
    const expense = await createExpense(headers, company.companyId);
    const blocked = await requestApp(app(), `/api/v1/expenses/${expense.id}/post`, jsonRequest({}, headers));
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).error.code).toBe('RECEIPT_REQUIRED');

    await presignAndConfirm(headers, 'expense', expense.id);
    const posted = await requestApp(app(), `/api/v1/expenses/${expense.id}/post`, jsonRequest({}, headers));
    expect(posted.status).toBe(200);
  });

  it('searches receipts by supplier bill number, amount range and project', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const supplier = await createContact(company.companyId);
    const projectId = await createProject(company.companyId);

    // bill with receipt
    const billRes = await requestApp(
      app(),
      '/api/v1/bills',
      jsonRequest(
        {
          contactId: supplier,
          supplierBillNo: 'SUP-777',
          billDate: '2026-03-01',
          dueDate: '2026-03-31',
          projectId,
          items: [{ description: 'X', quantity: 1, unitPrice: '500.00', taxRate: 0 }],
        },
        headers,
      ),
    );
    expect(billRes.status).toBe(201);
    const bill = (await billRes.json()).data;
    await presignAndConfirm(headers, 'bill', bill.id);

    // expense with receipt, different project-less
    const expense = await createExpense(headers, company.companyId, { amount: '50.00', taxAmount: '0' });
    await presignAndConfirm(headers, 'expense', expense.id);

    // voucher with receipt
    const voucher = await createVoucher(headers, { amount: '700.00' });
    await presignAndConfirm(headers, 'cash_voucher', voucher.id);

    // search by supplier bill number
    const byNo = await requestApp(app(), '/api/v1/receipts?q=SUP-777', { headers });
    const noRows = (await byNo.json()).data as { entityType: string; documentNumber: string }[];
    expect(noRows).toHaveLength(1);
    expect(noRows[0]!.entityType).toBe('bill');
    expect(noRows[0]!.documentNumber).toBeTruthy();

    // search by amount range: only the 700 voucher
    const byAmount = await requestApp(app(), '/api/v1/receipts?minAmount=600&maxAmount=800', { headers });
    const amountRows = (await byAmount.json()).data as { entityType: string; amount: string }[];
    expect(amountRows).toHaveLength(1);
    expect(amountRows[0]!.entityType).toBe('cash_voucher');
    expect(amountRows[0]!.amount).toBe('700.00');

    // search by project: only the bill
    const byProject = await requestApp(app(), `/api/v1/receipts?projectId=${projectId}`, { headers });
    const projRows = (await byProject.json()).data as { entityType: string }[];
    expect(projRows).toHaveLength(1);
    expect(projRows[0]!.entityType).toBe('bill');

    // thumbnail flag for image mime
    const img = await createExpense(headers, company.companyId);
    await presignAndConfirm(headers, 'expense', img.id, 'image/png', 32, 'r.png');
    const thumb = await requestApp(app(), `/api/v1/receipts?entityType=expense&q=Fuel`, { headers });
    const thumbRows = (await thumb.json()).data as { thumbnail: boolean; fileName: string }[];
    expect(thumbRows.some((r) => r.thumbnail && r.fileName === 'r.png')).toBe(true);
  });

  it('scopes attachments to the company and blocks delete on posted documents', async () => {
    const companyA = await createTestCompany('owner');
    const companyB = await createTestCompany('owner');
    const headersA = await headersFor('owner', companyA.userId, companyA.companyId);
    const headersB = await headersFor('owner', companyB.userId, companyB.companyId);

    const expenseA = await createExpense(headersA, companyA.companyId);
    const { attachment } = await presignAndConfirm(headersA, 'expense', expenseA.id);

    // other company cannot see or use it
    const foreignUrl = await requestApp(app(), `/api/v1/attachments/${attachment.id}/url`, { headers: headersB });
    expect(foreignUrl.status).toBe(404);
    const foreignDelete = await requestApp(
      app(),
      `/api/v1/attachments/${attachment.id}`,
      { method: 'DELETE', headers: headersB },
    );
    expect(foreignDelete.status).toBe(404);

    // delete allowed while the expense is draft
    const delDraft = await requestApp(app(), `/api/v1/attachments/${attachment.id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    expect(delDraft.status).toBe(204);

    // delete blocked once the parent document is posted
    const expense2 = await createExpense(headersA, companyA.companyId);
    const { attachment: att2 } = await presignAndConfirm(headersA, 'expense', expense2.id);
    await requestApp(app(), `/api/v1/expenses/${expense2.id}/post`, jsonRequest({}, headersA));
    const delPosted = await requestApp(app(), `/api/v1/attachments/${att2.id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    expect(delPosted.status).toBe(409);
  });

  it('enforces roles and auth on the new endpoints', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const expense = await createExpense(headers, company.companyId);

    const noAuth = await requestApp(
      app(),
      '/api/v1/expenses',
      jsonRequest({ date: '2026-03-01', payeeName: 'X', amount: '1', expenseAccountId: randomUUID(), paidFromAccountId: randomUUID() }),
    );
    expect(noAuth.status).toBe(401);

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

    const post = await requestApp(app(), `/api/v1/expenses/${expense.id}/post`, jsonRequest({}, deHeaders));
    expect(post.status).toBe(403);
    const voucher = await createVoucher(headers);
    const approve = await requestApp(app(), `/api/v1/cash-vouchers/${voucher.id}/approve`, jsonRequest({}, deHeaders));
    expect(approve.status).toBe(403);
    const pay = await payVoucherBody(deHeaders, company.companyId, voucher.id);
    expect(pay.status).toBe(403);

    const foreign = await requestApp(app(), `/api/v1/expenses/${randomUUID()}`, { headers });
    expect(foreign.status).toBe(404);
    const badStatus = await requestApp(app(), '/api/v1/expenses?status=weird', { headers });
    expect(badStatus.status).toBe(400);
  });
});
