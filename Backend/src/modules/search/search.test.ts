import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs, type TestCompany } from '../../../tests/helpers/index.js';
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

async function headersFor(
  role: CompanyRole,
  userId: string,
  companyId: string,
): Promise<Record<string, string>> {
  const token = await loginAs(role, userId);
  return authHeaders(token, companyId);
}

interface SearchResultItem {
  type: string;
  id: string;
  title: string;
  subtitle: string | null;
  amount: string | null;
  date: string | null;
  url: string;
}

interface SearchGroup {
  type: string;
  results: SearchResultItem[];
}

interface SearchBody {
  data?: { query?: string; groups?: SearchGroup[] };
}

async function search(
  headers: Record<string, string>,
  params: Record<string, string>,
): Promise<{ status: number; body: SearchBody | null; headers: Headers }> {
  const qs = new URLSearchParams(params).toString();
  const response = await requestApp(app(), `/api/v1/search?${qs}`, { headers });
  const body = (await response.json().catch(() => null)) as SearchBody | null;
  return { status: response.status, body, headers: response.headers };
}

function groupOf(body: SearchBody | null, type: string): SearchGroup | undefined {
  return (body?.data?.groups ?? []).find((g) => g.type === type);
}

async function insertContact(
  companyId: string,
  name: string,
  extra: { tin?: string; phone?: string; type?: string } = {},
): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name, tin, phone)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [companyId, extra.type ?? 'client', name, extra.tin ?? null, extra.phone ?? null],
  );
  return result.rows[0]!.id;
}

async function insertInvoice(companyId: string, contactId: string, number: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO invoices (company_id, number, contact_id, issue_date, due_date,
                           status, subtotal, tax_total, total)
     VALUES ($1, $2, $3, '2026-01-10', '2026-02-10', 'draft', 100, 18, 118)
     RETURNING id`,
    [companyId, number, contactId],
  );
  return result.rows[0]!.id;
}

async function insertBill(companyId: string, contactId: string, number: string, supplierBillNo: string | null): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO bills (company_id, number, supplier_bill_no, contact_id, bill_date, due_date,
                        status, subtotal, tax_total, total)
     VALUES ($1, $2, $3, $4, '2026-01-10', '2026-02-10', 'draft', 100, 18, 118)
     RETURNING id`,
    [companyId, number, supplierBillNo, contactId],
  );
  return result.rows[0]!.id;
}

async function insertExpense(companyId: string, number: string, payeeName: string): Promise<string> {
  const account = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND system_key = 'CASH' LIMIT 1`,
    [companyId],
  );
  const accountId = account.rows[0]?.id;
  if (!accountId) throw new Error('seeded CASH account missing');
  const result = await query<{ id: string }>(
    `INSERT INTO expenses (company_id, number, expense_date, payee_name,
                           expense_account_id, paid_from_account_id, amount, tax_amount, total, status)
     VALUES ($1, $2, '2026-01-10', $3, $4, $4, 100, 18, 118, 'posted')
     RETURNING id`,
    [companyId, number, payeeName, accountId],
  );
  return result.rows[0]!.id;
}

async function insertVoucher(companyId: string, voucherNo: string, payeeName: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO cash_vouchers (company_id, voucher_no, voucher_date, payee_name, purpose, amount, status)
     VALUES ($1, $2, '2026-01-10', $3, 'office supplies', 50000, 'paid')
     RETURNING id`,
    [companyId, voucherNo, payeeName],
  );
  return result.rows[0]!.id;
}

async function insertEmployee(companyId: string, employeeNo: string, fullName: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO employees (company_id, employee_no, full_name, basic_salary, hire_date)
     VALUES ($1, $2, $3, 800000, '2025-01-01') RETURNING id`,
    [companyId, employeeNo, fullName],
  );
  return result.rows[0]!.id;
}

async function insertProject(companyId: string, code: string, name: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, budget_amount)
     VALUES ($1, $2, $3, 5000000) RETURNING id`,
    [companyId, code, name],
  );
  return result.rows[0]!.id;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('search feature', () => {
  let owner: TestCompany;
  let viewer: TestCompany;
  let other: TestCompany;
  let ownerHeaders: Record<string, string>;
  let viewerHeaders: Record<string, string>;
  let otherHeaders: Record<string, string>;

  const marker = randomUUID().slice(0, 8);
  let contactId: string;
  let invoiceId: string;
  let invoiceId2 = '';
  let billId: string;
  let expenseId: string;
  let voucherId: string;
  let employeeId: string;
  let projectId: string;

  beforeAll(async () => {
    owner = await createTestCompany('owner');
    viewer = await createTestCompany('viewer');
    other = await createTestCompany('owner');
    ownerHeaders = await headersFor('owner', owner.userId, owner.companyId);
    viewerHeaders = await headersFor('viewer', viewer.userId, viewer.companyId);
    otherHeaders = await headersFor('owner', other.userId, other.companyId);

    contactId = await insertContact(owner.companyId, `Acme ${marker} Construction`, {
      tin: `TIN-${marker}`,
      phone: '0712000001',
    });
    invoiceId = await insertInvoice(owner.companyId, contactId, `INV-${marker}-0001`);
    invoiceId2 = await insertInvoice(owner.companyId, contactId, `INV-${marker}-0002`);
    const supplierId = await insertContact(owner.companyId, `BuildMart ${marker} Suppliers`, { type: 'supplier' });
    billId = await insertBill(owner.companyId, supplierId, `BILL-${marker}-1`, `SUP-${marker}-9`);
    expenseId = await insertExpense(owner.companyId, `EXP-${marker}-1`, `Fuel ${marker} Station`);
    voucherId = await insertVoucher(owner.companyId, `CV-${marker}-1`, `Office ${marker} Mart`);
    employeeId = await insertEmployee(owner.companyId, `EMP-${marker}`, `Jane ${marker} Payroll`);
    projectId = await insertProject(owner.companyId, `PRJ-${marker}`, `Skyline ${marker} Tower`);

    // Same-named fixtures in the other company for isolation checks.
    await insertContact(other.companyId, `Acme ${marker} Construction`, { tin: `TIN-${marker}` });
    await insertEmployee(other.companyId, `EMP-${marker}`, `Jane ${marker} Payroll`);
  });

  afterAll(async () => {
    // Test companies are unique per run; rows are left in place like other feature tests.
  });

  it('returns grouped results with type, id, title, subtitle, amount, date and url', async () => {
    const { status, body } = await search(ownerHeaders, { q: marker, limit: '5' });
    expect(status).toBe(200);
    expect(body?.data?.query).toBe(marker);
    const groups = body?.data?.groups ?? [];
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.results.length).toBeLessThanOrEqual(5);
      for (const r of group.results) {
        expect(r).toMatchObject({ type: expect.any(String), id: expect.any(String), title: expect.any(String), url: expect.any(String) });
        expect(r.url).toMatch(/^\//);
      }
    }
    const contacts = groupOf(body, 'contacts');
    expect(contacts?.results.some((r) => r.id === contactId)).toBe(true);
    const invoices = groupOf(body, 'invoices');
    expect(invoices?.results.some((r) => r.id === invoiceId)).toBe(true);
    expect(invoices?.results.some((r) => r.id === invoiceId2)).toBe(true);
    const projects = groupOf(body, 'projects');
    expect(projects?.results.some((r) => r.id === projectId)).toBe(true);
  });

  it('ranks an exact number match before prefix and fuzzy matches', async () => {
    const { status, body } = await search(ownerHeaders, { q: `INV-${marker}-0001`, limit: '5' });
    expect(status).toBe(200);
    const invoices = groupOf(body, 'invoices');
    expect(invoices).toBeDefined();
    expect(invoices!.results[0]!.id).toBe(invoiceId);
    expect(invoices!.results[0]!.title).toBe(`INV-${marker}-0001`);
  });

  it('tolerates typos via trigram fuzzy matching', async () => {
    // "Constructon" is a one-letter typo of "Construction".
    const { status, body } = await search(ownerHeaders, { q: `Acme ${marker} Constructon`, limit: '5' });
    expect(status).toBe(200);
    const contacts = groupOf(body, 'contacts');
    expect(contacts?.results.some((r) => r.id === contactId)).toBe(true);
  });

  it('finds bills by supplier bill number and expenses/vouchers by payee', async () => {
    const billSearch = await search(ownerHeaders, { q: `SUP-${marker}-9`, limit: '5' });
    expect(billSearch.status).toBe(200);
    expect(groupOf(billSearch.body, 'bills')?.results.some((r) => r.id === billId)).toBe(true);

    const expenseSearch = await search(ownerHeaders, { q: `Fuel ${marker}`, limit: '5' });
    expect(expenseSearch.status).toBe(200);
    expect(groupOf(expenseSearch.body, 'expenses')?.results.some((r) => r.id === expenseId)).toBe(true);

    const voucherSearch = await search(ownerHeaders, { q: `Office ${marker} Mart`, limit: '5' });
    expect(voucherSearch.status).toBe(200);
    expect(groupOf(voucherSearch.body, 'vouchers')?.results.some((r) => r.id === voucherId)).toBe(true);
  });

  it('hides payroll results (employees) from viewers', async () => {
    const ownerResult = await search(ownerHeaders, { q: `Jane ${marker}`, limit: '5' });
    expect(groupOf(ownerResult.body, 'employees')?.results.some((r) => r.id === employeeId)).toBe(true);

    // Give the viewer company its own matching employee to prove filtering, not absence.
    await insertEmployee(viewer.companyId, `EMP-${marker}`, `Jane ${marker} Viewer`);
    const viewerResult = await search(viewerHeaders, { q: `Jane ${marker}`, limit: '5' });
    expect(viewerResult.status).toBe(200);
    const employees = groupOf(viewerResult.body, 'employees');
    expect(employees === undefined || employees.results.length === 0).toBe(true);
  });

  it('respects the per-group limit', async () => {
    for (let i = 0; i < 4; i++) {
      await insertContact(owner.companyId, `Limitcheck ${marker} Contact ${i}`);
    }
    const { status, body } = await search(ownerHeaders, { q: `Limitcheck ${marker}`, limit: '2' });
    expect(status).toBe(200);
    const contacts = groupOf(body, 'contacts');
    expect(contacts).toBeDefined();
    expect(contacts!.results.length).toBeLessThanOrEqual(2);
    expect(contacts!.results.length).toBe(2);
  });

  it('does not leak another company\'s records', async () => {
    const { status, body } = await search(otherHeaders, { q: marker, limit: '5' });
    expect(status).toBe(200);
    const contacts = groupOf(body, 'contacts');
    const ids = (contacts?.results ?? []).map((r) => r.id);
    expect(ids).not.toContain(contactId);
    expect(ids).not.toContain(invoiceId);
    expect(ids).not.toContain(employeeId);
  });

  it('validates q and limit (400), requires auth (401)', async () => {
    expect((await search(ownerHeaders, { q: 'x' })).status).toBe(400);
    expect((await search(ownerHeaders, {})).status).toBe(400);
    expect((await search(ownerHeaders, { q: marker, limit: '0' })).status).toBe(400);
    expect((await search(ownerHeaders, { q: marker, limit: '99' })).status).toBe(400);
    expect((await search(ownerHeaders, { q: marker, limit: 'abc' })).status).toBe(400);

    const noAuth = await requestApp(app(), `/api/v1/search?q=${marker}`);
    expect(noAuth.status).toBe(401);
  });

  it('handles concurrent identical searches', async () => {
    const [a, b] = await Promise.all([
      search(ownerHeaders, { q: `INV-${marker}-0001`, limit: '5' }),
      search(ownerHeaders, { q: `INV-${marker}-0001`, limit: '5' }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(groupOf(a.body, 'invoices')?.results[0]?.id).toBe(invoiceId);
    expect(groupOf(b.body, 'invoices')?.results[0]?.id).toBe(invoiceId);
  });

  it('keeps list endpoints under 5 queries per request', async () => {
    const endpoints = ['/api/v1/invoices', '/api/v1/bills', '/api/v1/payments', '/api/v1/contacts', '/api/v1/expenses', '/api/v1/search?q=' + marker];
    for (const path of endpoints) {
      const response = await requestApp(app(), path, { headers: ownerHeaders });
      expect(response.status).toBe(200);
      const count = Number(response.headers.get('X-Query-Count') ?? '999');
      expect(count, `${path} used ${count} queries`).toBeLessThanOrEqual(5);
    }
  });

  it.runIf(process.env.SEARCH_PERF_DATASET === '1')(
    'meets latency targets on the seeded 200k-line dataset',
    async () => {
      const companyId = process.env.PERF_COMPANY_ID;
      expect(companyId).toBeTruthy();
      const headers = await headersFor('owner', owner.userId, companyId!);
      const targets: Array<{ path: string; maxMs: number }> = [
        { path: `/api/v1/invoices?limit=25`, maxMs: 500 },
        { path: `/api/v1/search?q=INV&limit=5`, maxMs: 500 },
        { path: `/api/v1/reports/trial-balance`, maxMs: 500 },
      ];
      for (const t of targets) {
        const durations: number[] = [];
        for (let i = 0; i < 10; i++) {
          const started = performance.now();
          const response = await requestApp(app(), t.path, { headers });
          durations.push(performance.now() - started);
          expect(response.status).toBe(200);
        }
        durations.sort((a, b) => a - b);
        const p95 = durations[Math.floor(durations.length * 0.95) - 1] ?? durations.at(-1)!;
        expect(p95, `${t.path} p95 ${p95.toFixed(1)}ms exceeds ${t.maxMs}ms`).toBeLessThanOrEqual(t.maxMs);
      }
    },
    120_000,
  );
});
