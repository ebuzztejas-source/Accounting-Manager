import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Decimal from 'decimal.js';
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

async function memberHeaders(companyId: string, role: CompanyRole) {
  const userId = randomUUID();
  await query(
    `INSERT INTO users (id, email, password_hash, full_name)
     VALUES ($1, $2, 'test-hash', 'Reports Test User')`,
    [userId, `reports-${randomUUID()}@example.test`],
  );
  await query(
    `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
    [companyId, userId, role],
  );
  return headersFor(role, userId, companyId);
}

async function accountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND code = $2`,
    [companyId, code],
  );
  return result.rows[0]!.id;
}

async function bankAccountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT ba.id FROM bank_accounts ba
       JOIN accounts a ON a.id = ba.account_id
      WHERE ba.company_id = $1 AND a.code = $2`,
    [companyId, code],
  );
  return result.rows[0]!.id;
}

async function createContact(companyId: string, type: string, name: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, type, name],
  );
  return result.rows[0]!.id;
}

async function createProject(companyId: string, name = 'Report Project'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, `PRJ-${randomUUID().slice(0, 8)}`, name],
  );
  return result.rows[0]!.id;
}

interface DocResult {
  id: string;
  number?: string;
  status?: string;
}

async function createAndPostInvoice(
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<DocResult> {
  const created = await requestApp(app(), '/api/v1/invoices', jsonRequest(body, headers));
  expect(created.status).toBe(201);
  const invoice = (await created.json()).data as DocResult;
  const posted = await requestApp(
    app(),
    `/api/v1/invoices/${invoice.id}/post`,
    jsonRequest({}, headers),
  );
  expect(posted.status).toBe(200);
  return (await posted.json()).data as DocResult;
}

async function createAndPostBill(
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<DocResult> {
  const created = await requestApp(app(), '/api/v1/bills', jsonRequest(body, headers));
  expect(created.status).toBe(201);
  const bill = (await created.json()).data as DocResult;
  const posted = await requestApp(app(), `/api/v1/bills/${bill.id}/post`, jsonRequest({}, headers));
  expect(posted.status).toBe(200);
  return (await posted.json()).data as DocResult;
}

async function getJson(path: string, headers: Record<string, string>) {
  const res = await requestApp(app(), path, { headers });
  return { status: res.status, headers: res.headers, body: res.status === 200 ? await res.json() : null };
}

const d = (v: unknown) => new Decimal(String(v ?? 0));

describe.skipIf(!process.env.TEST_DATABASE_URL)('reports feature', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds the full scenario and verifies every report by hand', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;

    const clientA = await createContact(cid, 'client', 'Client Alpha');
    const clientB = await createContact(cid, 'client', 'Client Beta');
    const supplier1 = await createContact(cid, 'supplier', 'Supplier One');
    const supplier2 = await createContact(cid, 'supplier', 'Supplier Two');

    // opening capital so the balance sheet is realistic: Dr 1010 / Cr 3000 = 500000
    const opening = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-03-01',
          memo: 'Opening capital',
          lines: [
            { account: await accountIdByCode(cid, '1010'), debit: '500000.00', description: 'Capital in' },
            { account: await accountIdByCode(cid, '3000'), credit: '500000.00', description: 'Owner capital' },
          ],
        },
        headers,
      ),
    );
    expect(opening.status).toBe(201);

    // 2 invoices (posted)
    const inv1 = await createAndPostInvoice(headers, {
      contactId: clientA,
      issueDate: '2026-03-05',
      dueDate: '2026-03-20',
      items: [{ description: 'Consulting', quantity: 1, unitPrice: '100000', taxRate: 18 }],
    });
    await createAndPostInvoice(headers, {
      contactId: clientB,
      issueDate: '2026-03-10',
      dueDate: '2026-04-10',
      items: [{ description: 'Materials', quantity: 2, unitPrice: '25000', taxRate: 18 }],
    });
    // totals: inv1 118000 (100000+18000), inv2 59000 (50000+9000)

    // 1 payment received 50000 allocated to inv1 (Dr 1010 / Cr AR)
    const pay = await requestApp(
      app(),
      '/api/v1/payments',
      jsonRequest(
        {
          direction: 'received',
          contactId: clientA,
          accountId: await accountIdByCode(cid, '1010'),
          date: '2026-03-15',
          amount: '50000.00',
          method: 'cash',
          allocations: [{ invoiceId: inv1.id, amount: '50000.00' }],
        },
        headers,
      ),
    );
    expect(pay.status).toBe(201);

    // 2 bills (posted)
    await createAndPostBill(headers, {
      contactId: supplier1,
      billDate: '2026-03-08',
      dueDate: '2026-03-25',
      supplierBillNo: 'SUP-100',
      items: [
        {
          description: 'Cement',
          quantity: 1,
          unitPrice: '80000',
          taxRate: 18,
          expenseAccountId: await accountIdByCode(cid, '5000'),
        },
      ],
    });
    await createAndPostBill(headers, {
      contactId: supplier2,
      billDate: '2026-03-12',
      dueDate: '2026-04-12',
      supplierBillNo: 'SUP-200',
      items: [
        {
          description: 'Tools',
          quantity: 1,
          unitPrice: '30000',
          taxRate: 0,
          expenseAccountId: await accountIdByCode(cid, '5100'),
        },
      ],
    });

    // 1 expense: 20000 + 3600 VAT input, paid from bank 1020
    const exp = await requestApp(
      app(),
      '/api/v1/expenses',
      jsonRequest(
        {
          date: '2026-03-15',
          payeeName: 'Office Supplies',
          amount: '20000.00',
          taxAmount: '3600.00',
          expenseAccountId: await accountIdByCode(cid, '6130'),
          paidFromAccountId: await accountIdByCode(cid, '1020'),
          method: 'bank',
          status: 'posted',
        },
        headers,
      ),
    );
    expect(exp.status).toBe(201);

    // payroll: 1 employee basic 300000 -> approve -> pay
    const emp = await requestApp(
      app(),
      '/api/v1/employees',
      jsonRequest({ fullName: 'Payroll Person', basicSalary: '300000', hireDate: '2025-01-01' }, headers),
    );
    expect(emp.status).toBe(201);
    const run = await requestApp(
      app(),
      '/api/v1/payroll/runs',
      jsonRequest({ year: 2026, month: 3, payDate: '2026-03-31' }, headers),
    );
    expect(run.status).toBe(201);
    const runId = ((await run.json()).data as { id: string }).id;
    const approve = await requestApp(
      app(),
      `/api/v1/payroll/runs/${runId}/approve`,
      jsonRequest({}, headers),
    );
    expect(approve.status).toBe(200);
    const payRun = await requestApp(
      app(),
      `/api/v1/payroll/runs/${runId}/pay`,
      jsonRequest({ bankAccountId: await accountIdByCode(cid, '1020'), date: '2026-03-31' }, headers),
    );
    expect(payRun.status).toBe(200);

    // 1 bank transfer: seeded bank acct (1020) -> new bank account, 10000 + 500 fee
    const newBank = await requestApp(
      app(),
      '/api/v1/bank-accounts',
      jsonRequest({ bankName: 'CRDB', accountName: 'Payroll Account' }, headers),
    );
    expect(newBank.status).toBe(201);
    const newBankAcctId = ((await newBank.json()).data as { id: string }).id;
    const transfer = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest(
        {
          from: await bankAccountIdByCode(cid, '1020'),
          to: newBankAcctId,
          amount: '10000.00',
          fee: '500.00',
          date: '2026-03-20',
          reference: 'Float top-up',
        },
        headers,
      ),
    );
    expect(transfer.status).toBe(201);

    // ---------- P&L ----------
    const pl = await getJson('/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31', headers);
    expect(pl.status).toBe(200);
    const plData = pl.body!.data as {
      totalIncome: string;
      totalCost: string;
      grossProfit: string;
      totalExpenses: string;
      netProfit: string;
      income: Array<{ code: string; amount: string }>;
      costOfSales: Array<{ code: string; amount: string }>;
      expenses: Array<{ code: string; amount: string }>;
    };
    // hand calc: income 150000 (100000+50000); cost 110000 (80000+30000);
    // expenses 362500 = office 20000 + bank charges 500 + salaries 300000
    //   + employer NSSF 30000 + SDL 10500 + WCF 1500
    expect(d(plData.totalIncome).eq(150000)).toBe(true);
    expect(d(plData.totalCost).eq(110000)).toBe(true);
    expect(d(plData.grossProfit).eq(40000)).toBe(true);
    expect(d(plData.totalExpenses).eq(362500)).toBe(true);
    expect(d(plData.netProfit).eq(-322500)).toBe(true);
    const plByCode = new Map(
      [...plData.income, ...plData.costOfSales, ...plData.expenses].map((r) => [r.code, r.amount]),
    );
    expect(d(plByCode.get('4000')).eq(150000)).toBe(true);
    expect(d(plByCode.get('5000')).eq(80000)).toBe(true);
    expect(d(plByCode.get('5100')).eq(30000)).toBe(true);
    expect(d(plByCode.get('6000')).eq(300000)).toBe(true);
    expect(d(plByCode.get('6010')).eq(30000)).toBe(true);
    expect(d(plByCode.get('6020')).eq(10500)).toBe(true);
    expect(d(plByCode.get('6030')).eq(1500)).toBe(true);
    expect(d(plByCode.get('6130')).eq(20000)).toBe(true);
    expect(d(plByCode.get('6140')).eq(500)).toBe(true);

    // ---------- Balance sheet ----------
    const bs = await getJson('/api/v1/reports/balance-sheet?asOf=2026-03-31', headers);
    expect(bs.status).toBe(200);
    const bsData = bs.body!.data as {
      isBalanced: boolean;
      totalAssets: string;
      totalLiabilities: string;
      totalEquity: string;
      assets: Array<{ code: string; amount: string }>;
      liabilities: Array<{ code: string; amount: string }>;
      equity: Array<{ code: string; amount: string }>;
    };
    expect(bsData.isBalanced).toBe(true);
    const bsAsset = new Map(bsData.assets.map((r) => [r.code, r.amount]));
    const bsLiab = new Map(bsData.liabilities.map((r) => [r.code, r.amount]));
    // AR = 118000+59000-50000 = 127000 ; AP = 94400+30000 = 124400
    // VAT_OUTPUT = 27000 ; VAT_INPUT = 18000
    expect(d(bsAsset.get('1100')).eq(127000)).toBe(true);
    expect(d(bsAsset.get('1200')).eq(18000)).toBe(true);
    expect(d(bsLiab.get('2000')).eq(124400)).toBe(true);
    expect(d(bsLiab.get('2100')).eq(27000)).toBe(true);
    // 1010 cash = 500000 opening + 50000 receipt = 550000
    expect(d(bsAsset.get('1010')).eq(550000)).toBe(true);
    // 1020 bank = -(23600 expense + 10500 transfer + 270000 payroll) = -304100
    expect(d(bsAsset.get('1020')).eq(-304100)).toBe(true);
    // equity: owner capital 500000 + earnings -322500 = 177500
    const bsEquity = new Map(bsData.equity.map((r) => [r.code, r.amount]));
    expect(d(bsEquity.get('3000')).eq(500000)).toBe(true);
    expect(d(bsData.totalAssets).eq(d(bsData.totalLiabilities).plus(bsData.totalEquity))).toBe(true);

    // ---------- VAT ----------
    const vat = await getJson('/api/v1/reports/vat?from=2026-03-01&to=2026-03-31', headers);
    expect(vat.status).toBe(200);
    const vatData = vat.body!.data as {
      months: Array<{
        month: string;
        outputVat: string;
        inputVat: string;
        payable: string;
        refundable: string;
        outputDocs?: number;
        inputDocs?: number;
      }>;
    };
    const march = vatData.months.find((m) => m.month === '2026-03-01')!;
    expect(d(march.outputVat).eq(27000)).toBe(true);
    expect(d(march.inputVat).eq(18000)).toBe(true);
    expect(d(march.payable).eq(9000)).toBe(true);
    expect(d(march.refundable).eq(0)).toBe(true);

    // ---------- Ageing ----------
    const ar = await getJson('/api/v1/reports/ageing/receivables?asOf=2026-03-31', headers);
    expect(ar.status).toBe(200);
    const arData = ar.body!.data as {
      totals: Record<string, string>;
      parties: Array<{ name: string; total: string; totals: Record<string, string> }>;
    };
    // inv1 balance 68000 due 03-20 -> 11 days -> days1to30 ; inv2 59000 due 04-10 -> current
    expect(d(arData.totals.current).eq(59000)).toBe(true);
    expect(d(arData.totals.days1to30).eq(68000)).toBe(true);
    expect(d(arData.totals.total).eq(127000)).toBe(true);
    const partyA = arData.parties.find((p) => p.name === 'Client Alpha')!;
    expect(d(partyA.total).eq(68000)).toBe(true);

    const ap = await getJson('/api/v1/reports/ageing/payables?asOf=2026-03-31', headers);
    const apData = ap.body!.data as { totals: Record<string, string> };
    // bill1 94400 due 03-25 -> 6 days -> days1to30 ; bill2 30000 due 04-12 -> current
    expect(d(apData.totals.current).eq(30000)).toBe(true);
    expect(d(apData.totals.days1to30).eq(94400)).toBe(true);

    // ---------- Balances owed ----------
    const owed = await getJson('/api/v1/reports/balances-owed?asOf=2026-03-31', headers);
    const owedData = owed.body!.data as {
      receivables: { total: string; overdue: string; byParty: Array<{ name: string }> };
      payables: { total: string; overdue: string };
    };
    expect(d(owedData.receivables.total).eq(127000)).toBe(true);
    expect(d(owedData.receivables.overdue).eq(68000)).toBe(true);
    expect(d(owedData.payables.total).eq(124400)).toBe(true);
    expect(d(owedData.payables.overdue).eq(94400)).toBe(true);

    // ---------- Cash position ----------
    const cash = await getJson('/api/v1/reports/cash-position?asOf=2026-03-31', headers);
    const cashData = cash.body!.data as {
      total: string;
      accounts: Array<{ code: string; balance: string }>;
    };
    // 1010: 550000 ; 1020: -304100 ; new bank: +10000 -> 255900
    expect(d(cashData.total).eq(255900)).toBe(true);
    expect(cashData.accounts.length).toBe(3);

    // ---------- Dashboard ----------
    const dash = await getJson('/api/v1/dashboard', headers);
    expect(dash.status).toBe(200);
    const dashData = dash.body!.data as {
      thisMonth: { sales: string; expenses: string; profit: string };
      receivables: { total: string; overdue: string };
      payables: { total: string; overdue: string };
      cash: { total: string };
      profitByProject: unknown[];
      salesExpenseSeries: unknown[];
      overdueInvoices: Array<{ number: string; balance: string }>;
    };
    expect(d(dashData.receivables.total).eq(127000)).toBe(true);
    expect(d(dashData.payables.total).eq(124400)).toBe(true);
    expect(d(dashData.cash.total).eq(255900)).toBe(true);
    expect(dashData.salesExpenseSeries.length).toBeLessThanOrEqual(12);
    expect(dashData.overdueInvoices.some((i) => i.number === inv1.number)).toBe(true);
  }, 300_000);

  it('buckets ageing on exact boundary days', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;
    const client = await createContact(cid, 'client', 'Boundary Client');
    const asOf = '2026-06-30';
    // days overdue = asOf - dueDate : 30,31,60,61,90,91 + one future (current)
    const cases: Array<{ due: string; days: number; amount: string }> = [
      { due: '2026-05-31', days: 30, amount: '1000' },
      { due: '2026-05-30', days: 31, amount: '2000' },
      { due: '2026-05-01', days: 60, amount: '3000' },
      { due: '2026-04-30', days: 61, amount: '4000' },
      { due: '2026-04-01', days: 90, amount: '5000' },
      { due: '2026-03-31', days: 91, amount: '6000' },
      { due: '2026-07-15', days: -15, amount: '7000' },
    ];
    for (const c of cases) {
      await createAndPostInvoice(headers, {
        contactId: client,
        issueDate: c.due,
        dueDate: c.due,
        items: [{ description: 'Svc', quantity: 1, unitPrice: c.amount, taxRate: 0 }],
      });
    }
    const res = await getJson(`/api/v1/reports/ageing/receivables?asOf=${asOf}`, headers);
    expect(res.status).toBe(200);
    const data = res.body!.data as {
      totals: Record<string, string>;
      parties: Array<{ documents: Array<{ days: number | null; bucket: string; balance: string }> }>;
    };
    // 30->days1to30 (1000), 31->days31to60 (2000), 60->days31to60 (3000),
    // 61->days61to90 (4000), 90->days61to90 (5000), 91->days90plus (6000), future->current (7000)
    expect(d(data.totals.current).eq(7000)).toBe(true);
    expect(d(data.totals.days1to30).eq(1000)).toBe(true);
    expect(d(data.totals.days31to60).eq(5000)).toBe(true);
    expect(d(data.totals.days61to90).eq(9000)).toBe(true);
    expect(d(data.totals.days90plus).eq(6000)).toBe(true);
    expect(d(data.totals.total).eq(28000)).toBe(true);
    const docs = data.parties[0]!.documents;
    const byAmount = new Map(docs.map((doc) => [doc.balance, doc.bucket]));
    expect(byAmount.get('1000.00')).toBe('days1to30');
    expect(byAmount.get('2000.00')).toBe('days31to60');
    expect(byAmount.get('3000.00')).toBe('days31to60');
    expect(byAmount.get('4000.00')).toBe('days61to90');
    expect(byAmount.get('5000.00')).toBe('days61to90');
    expect(byAmount.get('6000.00')).toBe('days90plus');
    expect(byAmount.get('7000.00')).toBe('current');
  }, 240_000);

  it('P&L filtered by project plus the other project equals the company total', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;
    const projectA = await createProject(cid, 'Alpha Site');
    const projectB = await createProject(cid, 'Beta Site');
    const client = await createContact(cid, 'client', 'Proj Client');
    const supplier = await createContact(cid, 'supplier', 'Proj Supplier');

    // all activity tagged: invoice->A, bill->B, expense->A
    await createAndPostInvoice(headers, {
      contactId: client,
      projectId: projectA,
      issueDate: '2026-03-05',
      dueDate: '2026-03-20',
      items: [{ description: 'A work', quantity: 1, unitPrice: '100000', taxRate: 18 }],
    });
    await createAndPostBill(headers, {
      contactId: supplier,
      projectId: projectB,
      billDate: '2026-03-08',
      dueDate: '2026-03-25',
      items: [
        {
          description: 'B materials',
          quantity: 1,
          unitPrice: '40000',
          taxRate: 18,
          expenseAccountId: await accountIdByCode(cid, '5000'),
        },
      ],
    });
    const exp = await requestApp(
      app(),
      '/api/v1/expenses',
      jsonRequest(
        {
          date: '2026-03-15',
          payeeName: 'A expense',
          amount: '10000.00',
          taxAmount: '0',
          expenseAccountId: await accountIdByCode(cid, '6130'),
          paidFromAccountId: await accountIdByCode(cid, '1010'),
          method: 'cash',
          projectId: projectA,
          status: 'posted',
        },
        headers,
      ),
    );
    expect(exp.status).toBe(201);

    const total = await getJson('/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31', headers);
    const plA = await getJson(
      `/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31&projectId=${projectA}`,
      headers,
    );
    const plB = await getJson(
      `/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31&projectId=${projectB}`,
      headers,
    );
    expect(total.status).toBe(200);
    expect(plA.status).toBe(200);
    expect(plB.status).toBe(200);
    const t = total.body!.data as { totalIncome: string; totalCost: string; totalExpenses: string; netProfit: string };
    const a = plA.body!.data as typeof t;
    const b = plB.body!.data as typeof t;
    // A: income 100000, expenses 10000 ; B: cost 40000
    expect(d(a.totalIncome).eq(100000)).toBe(true);
    expect(d(a.totalExpenses).eq(10000)).toBe(true);
    expect(d(b.totalCost).eq(40000)).toBe(true);
    expect(d(t.totalIncome).eq(d(a.totalIncome).plus(b.totalIncome))).toBe(true);
    expect(d(t.totalCost).eq(d(a.totalCost).plus(b.totalCost))).toBe(true);
    expect(d(t.totalExpenses).eq(d(a.totalExpenses).plus(b.totalExpenses))).toBe(true);
    expect(d(t.netProfit).eq(d(a.netProfit).plus(b.netProfit))).toBe(true);

    // cross-company project id -> 404
    const other = await createTestCompany('owner');
    const otherProject = await createProject(other.companyId, 'Other');
    const bad = await getJson(
      `/api/v1/reports/profit-loss?projectId=${otherProject}`,
      headers,
    );
    expect(bad.status).toBe(404);
  }, 240_000);

  it('serves cache HIT then MISS after a new posting', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;
    const client = await createContact(cid, 'client', 'Cache Client');

    const first = await getJson('/api/v1/reports/profit-loss?from=2026-01-01&to=2026-12-31', headers);
    expect(first.status).toBe(200);
    expect(first.headers.get('x-cache')).toBe('MISS');
    const second = await getJson('/api/v1/reports/profit-loss?from=2026-01-01&to=2026-12-31', headers);
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(second.body).toEqual(first.body);

    // new posting bumps the company version -> next call is a MISS with fresh data
    await createAndPostInvoice(headers, {
      contactId: client,
      issueDate: '2026-03-05',
      dueDate: '2026-03-20',
      items: [{ description: 'New', quantity: 1, unitPrice: '10000', taxRate: 18 }],
    });
    const third = await getJson('/api/v1/reports/profit-loss?from=2026-01-01&to=2026-12-31', headers);
    expect(third.headers.get('x-cache')).toBe('MISS');
    const thirdData = third.body!.data as { totalIncome: string };
    expect(d(thirdData.totalIncome).eq(10000)).toBe(true);
  }, 180_000);

  it('excludes void documents from reports', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;
    const client = await createContact(cid, 'client', 'Void Client');

    const inv = await createAndPostInvoice(headers, {
      contactId: client,
      issueDate: '2026-03-05',
      dueDate: '2026-03-20',
      items: [{ description: 'Voidable', quantity: 1, unitPrice: '50000', taxRate: 18 }],
    });
    const before = await getJson('/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31', headers);
    expect(d((before.body!.data as { totalIncome: string }).totalIncome).eq(50000)).toBe(true);

    const voidRes = await requestApp(
      app(),
      `/api/v1/invoices/${inv.id}/void`,
      jsonRequest({ reason: 'Cancelled' }, headers),
    );
    expect(voidRes.status).toBe(200);

    const after = await getJson('/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31', headers);
    expect(d((after.body!.data as { totalIncome: string }).totalIncome).eq(0)).toBe(true);
    const vatAfter = await getJson('/api/v1/reports/vat?from=2026-03-01&to=2026-03-31', headers);
    const vatData = vatAfter.body!.data as { months: unknown[] };
    expect(vatData.months).toHaveLength(0);
  }, 180_000);

  it('enforces auth, roles and input validation', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    // 401 no token
    const noAuth = await requestApp(app(), '/api/v1/reports/profit-loss');
    expect(noAuth.status).toBe(401);
    const noAuthDash = await requestApp(app(), '/api/v1/dashboard');
    expect(noAuthDash.status).toBe(401);

    // 403 viewer lacks view_reports
    const viewerHeaders = await memberHeaders(company.companyId, 'viewer');
    const viewer = await getJson('/api/v1/reports/profit-loss', viewerHeaders);
    expect(viewer.status).toBe(403);
    const viewerDash = await getJson('/api/v1/dashboard', viewerHeaders);
    expect(viewerDash.status).toBe(403);

    // 400 bad dates / bad compare
    const badFrom = await getJson('/api/v1/reports/profit-loss?from=not-a-date', headers);
    expect(badFrom.status).toBe(400);
    const inverted = await getJson('/api/v1/reports/profit-loss?from=2026-05-01&to=2026-04-01', headers);
    expect(inverted.status).toBe(400);
    const badCompare = await getJson('/api/v1/reports/profit-loss?compare=year', headers);
    expect(badCompare.status).toBe(400);
    const badAsOf = await getJson('/api/v1/reports/balance-sheet?asOf=31/03/2026', headers);
    expect(badAsOf.status).toBe(400);

    // empty reports are valid
    const empty = await getJson('/api/v1/reports/balance-sheet?asOf=2026-01-01', headers);
    expect(empty.status).toBe(200);
    expect((empty.body!.data as { isBalanced: boolean }).isBalanced).toBe(true);
  }, 180_000);

  it('PERFORMANCE: 100k ledger lines, every report under 500 ms server time', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cid = company.companyId;

    const expenseAccount = await accountIdByCode(cid, '6130');
    const salesAccount = await accountIdByCode(cid, '4000');

    // 200 entries x 500 lines = 100,000 journal lines, dated inside the last 12 months
    const perf = await query(
      `WITH ents AS (
         INSERT INTO journal_entries (company_id, entry_no, entry_date, memo, source_type)
         SELECT $1, 'PERF-' || lpad(g::text, 6, '0'),
                (date_trunc('month', CURRENT_DATE) - (g % 11) * interval '1 month' + interval '10 days')::date,
                'perf', 'manual'
           FROM generate_series(1, 200) g
         RETURNING id
       )
       INSERT INTO journal_lines (entry_id, account_id, debit, credit, description)
       SELECT e.id,
              CASE WHEN s % 2 = 0 THEN $2::uuid ELSE $3::uuid END,
              CASE WHEN s % 2 = 0 THEN 100 ELSE 0 END,
              CASE WHEN s % 2 = 0 THEN 0 ELSE 100 END,
              'perf'
         FROM ents e CROSS JOIN generate_series(1, 500) s`,
      [cid, expenseAccount, salesAccount],
    );
    expect(perf.rowCount).toBe(100000);

    const paths = [
      '/api/v1/reports/profit-loss?from=2020-01-01&to=2030-12-31',
      '/api/v1/reports/balance-sheet?asOf=2030-12-31',
      '/api/v1/reports/vat?from=2020-01-01&to=2030-12-31',
      '/api/v1/reports/ageing/receivables?asOf=2030-12-31',
      '/api/v1/reports/ageing/payables?asOf=2030-12-31',
      '/api/v1/reports/balances-owed?asOf=2030-12-31',
      '/api/v1/reports/cash-position?asOf=2030-12-31',
      '/api/v1/reports/trial-balance?asOf=2030-12-31',
      '/api/v1/dashboard',
    ];
    const timings: Array<{ path: string; ms: number; cache: string | null }> = [];
    for (const path of paths) {
      const res = await getJson(path, headers);
      expect(res.status).toBe(200);
      const ms = Number(res.headers.get('x-report-ms') ?? res.headers.get('x-report-milliseconds') ?? 'NaN');
      timings.push({ path, ms, cache: res.headers.get('x-cache') });
      console.log(`PERF ${path} -> ${ms.toFixed(1)} ms (cache=${res.headers.get('x-cache')})`);
    }
    for (const t of timings) {
      expect(Number.isFinite(t.ms), `${t.path} missing X-Report-Ms header`).toBe(true);
      expect(t.ms, `${t.path} took ${t.ms} ms`).toBeLessThan(500);
    }
  }, 300_000);
});
