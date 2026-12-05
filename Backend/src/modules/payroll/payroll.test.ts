import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Decimal from 'decimal.js';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { pool, query } from '../../db.js';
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

/** Adds another member to an existing company and returns auth headers for them. */
async function memberHeaders(
  companyId: string,
  role: CompanyRole,
): Promise<Record<string, string>> {
  const userId = randomUUID();
  await query(
    `INSERT INTO users (id, email, password_hash, full_name)
     VALUES ($1, $2, 'test-hash', 'Payroll Test User')`,
    [userId, `payroll-${randomUUID()}@example.test`],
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

interface EmployeeRow {
  id: string;
  employeeNo: string;
  fullName: string;
  jobTitle?: string | null;
  basicSalary: string;
  isActive: boolean;
  terminationDate: string | null;
}

async function createEmployee(
  headers: Record<string, string>,
  extra: Record<string, unknown> = {},
): Promise<EmployeeRow> {
  const res = await requestApp(
    app(),
    '/api/v1/employees',
    jsonRequest(
      {
        fullName: `Employee ${randomUUID().slice(0, 8)}`,
        basicSalary: '500000.00',
        employmentType: 'permanent',
        ...extra,
      },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data as EmployeeRow;
}

interface RunRow {
  id: string;
  number: string;
  status: string;
  grossTotal: string;
  payeTotal: string;
  nssfEmployeeTotal: string;
  nssfEmployerTotal: string;
  sdlTotal: string;
  wcfTotal: string;
  advanceRecovered: string;
  netTotal: string;
  journalEntryId: string | null;
  items?: ItemRow[];
}

interface ItemRow {
  id: string;
  employeeId: string;
  employeeNo: string;
  basic: string;
  allowances: string;
  overtime: string;
  gross: string;
  nssfEmployee: string;
  taxableIncome: string;
  paye: string;
  otherDeductions: string;
  advanceRecovery: string;
  netPay: string;
  nssfEmployer: string;
  sdl: string;
  wcf: string;
  projectId: string | null;
  siteId: string | null;
}

async function createRun(
  headers: Record<string, string>,
  year = 2026,
  month = 1,
  payDate = '2026-01-31',
): Promise<RunRow> {
  const res = await requestApp(
    app(),
    '/api/v1/payroll/runs',
    jsonRequest({ year, month, payDate }, headers),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data as RunRow;
}

async function getRun(headers: Record<string, string>, id: string): Promise<RunRow> {
  const res = await requestApp(app(), `/api/v1/payroll/runs/${id}`, {
    headers,
  });
  expect(res.status).toBe(200);
  return (await res.json()).data as RunRow;
}

async function createAdvance(
  headers: Record<string, string>,
  employeeId: string,
  amount: string,
  monthlyRecovery: string,
  paidFromAccountId?: string,
): Promise<{ id: string; status: string; recovered: string; outstanding: string }> {
  const res = await requestApp(
    app(),
    '/api/v1/salary-advances',
    jsonRequest(
      {
        employeeId,
        date: '2026-01-05',
        amount,
        monthlyRecovery,
        ...(paidFromAccountId ? { paidFromAccountId } : {}),
      },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data;
}

async function journalTotals(entryId: string) {
  const result = await query<{ debit: string; credit: string }>(
    `SELECT COALESCE(SUM(debit),0)::text AS debit, COALESCE(SUM(credit),0)::text AS credit
       FROM journal_lines WHERE entry_id = $1`,
    [entryId],
  );
  return result.rows[0]!;
}

async function accountLineTotals(entryId: string) {
  const result = await query<{ code: string; debit: string; credit: string }>(
    `SELECT a.code, COALESCE(SUM(jl.debit),0)::text AS debit,
            COALESCE(SUM(jl.credit),0)::text AS credit
       FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
      WHERE jl.entry_id = $1
      GROUP BY a.code ORDER BY a.code`,
    [entryId],
  );
  return result.rows;
}

const d = (v: string | Decimal) => new Decimal(v);

describe.skipIf(!process.env.TEST_DATABASE_URL)('payroll feature', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('manages employees, pay items and termination', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    const employee = await createEmployee(headers, {
      fullName: 'Asha Juma',
      nidaNo: '1990010112345678',
      tin: '123-456-789',
      nssfNo: 'NSSF-001',
      jobTitle: 'Accountant',
      department: 'Finance',
      hireDate: '2025-01-15',
    });
    expect(employee.employeeNo).toMatch(/^EMP-/);
    expect(d(employee.basicSalary).eq(500000)).toBe(true);

    const patched = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}`,
      jsonRequest({ jobTitle: 'Senior Accountant', basicSalary: '550000' }, headers, 'PATCH'),
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()).data as EmployeeRow;
    expect(patchedBody.jobTitle).toBe('Senior Accountant');

    // pay items
    const allowance = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}/pay-items`,
      jsonRequest({ name: 'Housing', kind: 'allowance', amount: '100000', isTaxable: true }, headers),
    );
    expect(allowance.status).toBe(201);
    const deduction = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}/pay-items`,
      jsonRequest({ name: 'Union dues', kind: 'deduction', amount: '5000', isTaxable: false }, headers),
    );
    expect(deduction.status).toBe(201);
    const itemsRes = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}/pay-items`,
      { headers },
    );
    expect(itemsRes.status).toBe(200);
    const items = (await itemsRes.json()).data as Array<{ kind: string }>;
    expect(items).toHaveLength(2);

    // terminate
    const term = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}/terminate`,
      jsonRequest({ date: '2026-06-30' }, headers),
    );
    expect(term.status).toBe(200);
    const termed = (await term.json()).data as EmployeeRow;
    expect(termed.terminationDate).toBe('2026-06-30');

    // validation + auth + cross-company
    const bad = await requestApp(app(), '/api/v1/employees', jsonRequest({ basicSalary: '1' }, headers));
    expect(bad.status).toBe(400);
    const noAuth = await requestApp(app(), '/api/v1/employees', jsonRequest({ fullName: 'X' }));
    expect(noAuth.status).toBe(401);
    const other = await createTestCompany('owner');
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);
    const crossGet = await requestApp(app(), `/api/v1/employees/${employee.id}`, {
      headers: otherHeaders,
    });
    expect(crossGet.status).toBe(404);
    const crossPatch = await requestApp(
      app(),
      `/api/v1/employees/${employee.id}`,
      jsonRequest({ jobTitle: 'Nope' }, otherHeaders, 'PATCH'),
    );
    expect(crossPatch.status).toBe(404);
  }, 120_000);

  it('computes PAYE across every band boundary with NSSF, SDL and WCF', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    // taxable = gross - 10% NSSF = 0.9 * gross (rounded). gross = taxable / 0.9.
    // hand-built PAYE expectations for taxable income T:
    //   T <= 270000            -> 0
    //   270000 < T <= 520000   -> 0.08 * (T - 270000)
    //   520000 < T <= 760000   -> 20000 + 0.20 * (T - 520000)
    //   760000 < T <= 1000000  -> 68000 + 0.25 * (T - 760000)
    //   T > 1000000            -> 128000 + 0.30 * (T - 1000000)
    const cases: Array<{ gross: string; taxable: string; paye: string }> = [
      { gross: '300000.00', taxable: '270000.00', paye: '0.00' }, // exactly at band 1 edge -> 0%
      { gross: '300001.11', taxable: '270001.00', paye: '0.08' }, // 1 shilling into 8% band
      { gross: '577777.78', taxable: '520000.00', paye: '20000.00' }, // exactly at 20% edge
      { gross: '844444.44', taxable: '760000.00', paye: '68000.00' }, // exactly at 25% edge
      { gross: '1111111.11', taxable: '1000000.00', paye: '128000.00' }, // exactly at 30% edge
      { gross: '1111112.22', taxable: '1000001.00', paye: '128000.30' }, // 1 shilling into 30% band
    ];
    const employeeIds: string[] = [];
    for (const c of cases) {
      const employee = await createEmployee(headers, { basicSalary: c.gross });
      employeeIds.push(employee.id);
    }

    const run = await createRun(headers, 2026, 2, '2026-02-28');
    const full = await getRun(headers, run.id);
    expect(full.items).toHaveLength(6);

    const byEmployee = new Map(full.items!.map((item) => [item.employeeId, item]));
    for (const [index, c] of cases.entries()) {
      const item = byEmployee.get(employeeIds[index]!)!;
      expect(d(item.gross).eq(c.gross), `gross for case ${index}`).toBe(true);
      expect(d(item.taxableIncome).eq(c.taxable), `taxable for case ${index}`).toBe(true);
      expect(d(item.paye).eq(c.paye), `paye for case ${index}: got ${item.paye}`).toBe(true);
      // NSSF employee = 10% of gross; employer same; SDL 3.5%; WCF 0.5%
      // (engine rounds each to 2dp half-up before storing)
      const r2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const gross = d(c.gross);
      expect(d(item.nssfEmployee).eq(r2(gross.times('0.10')))).toBe(true);
      expect(d(item.nssfEmployer).eq(r2(gross.times('0.10')))).toBe(true);
      expect(d(item.sdl).eq(r2(gross.times('0.035')))).toBe(true);
      expect(d(item.wcf).eq(r2(gross.times('0.005')))).toBe(true);
      // net = gross - nssf - paye - other deductions - advance recovery
      const expectedNet = d(c.gross)
        .minus(item.nssfEmployee)
        .minus(item.paye)
        .minus(item.otherDeductions)
        .minus(item.advanceRecovery);
      expect(d(item.netPay).eq(expectedNet)).toBe(true);
    }

    // run totals equal the sum of items
    const sum = (key: keyof ItemRow) =>
      full.items!.reduce((acc, item) => acc.plus(d(item[key] as string)), new Decimal(0));
    expect(d(full.grossTotal).eq(sum('gross'))).toBe(true);
    expect(d(full.payeTotal).eq(sum('paye'))).toBe(true);
    expect(d(full.netTotal).eq(sum('netPay'))).toBe(true);
    expect(d(full.nssfEmployeeTotal).eq(sum('nssfEmployee'))).toBe(true);
    expect(d(full.nssfEmployerTotal).eq(sum('nssfEmployer'))).toBe(true);
    expect(d(full.sdlTotal).eq(sum('sdl'))).toBe(true);
    expect(d(full.wcfTotal).eq(sum('wcf'))).toBe(true);
  }, 180_000);

  it('recovers a salary advance over 3 months then marks it recovered', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const bankId = await accountIdByCode(company.companyId, '1010');

    const employee = await createEmployee(headers, { basicSalary: '600000.00' });
    const advance = await createAdvance(headers, employee.id, '30000.00', '10000.00', bankId);
    expect(advance.status).toBe('open');
    expect(d(advance.outstanding).eq(30000)).toBe(true);

    // advance posting: Dr STAFF_ADVANCES / Cr bank
    const advRow = await query<{ journalEntryId: string }>(
      `SELECT journal_entry_id AS "journalEntryId" FROM salary_advances WHERE id = $1`,
      [advance.id],
    );
    const advEntry = advRow.rows[0]!.journalEntryId;
    const advLines = await accountLineTotals(advEntry);
    const staffAdv = advLines.find((l) => l.code === '1150')!;
    const bank = advLines.find((l) => l.code === '1010')!;
    expect(d(staffAdv.debit).eq(30000)).toBe(true);
    expect(d(bank.credit).eq(30000)).toBe(true);

    for (const [index, month] of [3, 4, 5].entries()) {
      const run = await createRun(headers, 2026, month, `2026-0${month}-28`);
      const item = run.items!.find((i) => i.employeeId === employee.id)!;
      expect(d(item.advanceRecovery).eq(10000), `month ${month} recovery`).toBe(true);
      await requestApp(app(), `/api/v1/payroll/runs/${run.id}/approve`, jsonRequest({}, headers));
      const after = await query<{ recovered: string; status: string; outstanding: string }>(
        `SELECT recovered::text, status, (amount - recovered)::text AS outstanding
           FROM salary_advances WHERE id = $1`,
        [advance.id],
      );
      const expectedRecovered = (index + 1) * 10000;
      expect(d(after.rows[0]!.recovered).eq(expectedRecovered)).toBe(true);
      expect(d(after.rows[0]!.outstanding).eq(30000 - expectedRecovered)).toBe(true);
      if (index < 2) expect(after.rows[0]!.status).toBe('open');
      else expect(after.rows[0]!.status).toBe('recovered');
    }
  }, 240_000);

  it('approve posts a balanced journal matching run totals; lifecycle guards hold', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const hrHeaders = await memberHeaders(company.companyId, 'hr_payroll');

    const projectRes = await query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name) VALUES ($1, $2, 'Site Project') RETURNING id`,
      [company.companyId, `PRJ-${randomUUID().slice(0, 8)}`],
    );
    const projectId = projectRes.rows[0]!.id;
    const siteRes = await query<{ id: string }>(
      `INSERT INTO sites (company_id, project_id, name) VALUES ($1, $2, 'Main Site') RETURNING id`,
      [company.companyId, projectId],
    );
    const siteId = siteRes.rows[0]!.id;

    const empA = await createEmployee(headers, {
      basicSalary: '400000.00',
      projectId,
      siteId,
    });
    const empB = await createEmployee(headers, { basicSalary: '250000.00' });
    await requestApp(
      app(),
      `/api/v1/employees/${empA.id}/pay-items`,
      jsonRequest({ name: 'Transport', kind: 'allowance', amount: '50000' }, headers),
    );
    await requestApp(
      app(),
      `/api/v1/employees/${empB.id}/pay-items`,
      jsonRequest({ name: 'Advance deduction', kind: 'deduction', amount: '10000' }, headers),
    );

    const run = await createRun(headers, 2026, 6, '2026-06-30');
    expect(run.items).toHaveLength(2);

    // hr_payroll can prepare but not approve
    const hrApprove = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/approve`,
      jsonRequest({}, hrHeaders),
    );
    expect(hrApprove.status).toBe(403);

    // owner approves
    const approve = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/approve`,
      jsonRequest({}, headers),
    );
    expect(approve.status).toBe(200);
    const approved = (await approve.json()).data as RunRow;
    expect(approved.status).toBe('approved');
    expect(approved.journalEntryId).toBeTruthy();

    // journal balanced and per-account totals match run totals
    const totals = await journalTotals(approved.journalEntryId!);
    expect(d(totals.debit).eq(totals.credit)).toBe(true);
    const lines = await accountLineTotals(approved.journalEntryId!);
    const byCode = new Map(lines.map((l) => [l.code, l]));
    // SALARY_EXPENSE debit = gross; employer costs debit; credits = payables + net
    expect(d(byCode.get('6000')!.debit).eq(approved.grossTotal)).toBe(true);
    expect(d(byCode.get('6010')!.debit).eq(approved.nssfEmployerTotal)).toBe(true);
    expect(d(byCode.get('6020')!.debit).eq(approved.sdlTotal)).toBe(true);
    expect(d(byCode.get('6030')!.debit).eq(approved.wcfTotal)).toBe(true);
    // NSSF_PAYABLE credit = employee + employer portions
    const expectedNssfPayable = d(approved.nssfEmployeeTotal).plus(approved.nssfEmployerTotal);
    expect(d(byCode.get('2220')!.credit).eq(expectedNssfPayable)).toBe(true);
    expect(d(byCode.get('2210')!.credit).eq(approved.payeTotal)).toBe(true);
    expect(d(byCode.get('2200')!.credit).eq(approved.netTotal)).toBe(true);

    // project/site tagging on the tagged employee's lines
    const tagged = await query<{ projectId: string; siteId: string }>(
      `SELECT DISTINCT project_id AS "projectId", site_id AS "siteId"
         FROM journal_lines WHERE entry_id = $1 AND project_id IS NOT NULL`,
      [approved.journalEntryId],
    );
    expect(tagged.rows.length).toBeGreaterThan(0);
    expect(tagged.rows.every((r) => r.projectId === projectId && r.siteId === siteId)).toBe(true);

    // cannot approve twice
    const again = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/approve`,
      jsonRequest({}, headers),
    );
    expect(again.status).toBe(409);

    // pay: Dr SALARY_PAYABLE / Cr bank
    const bankId = await accountIdByCode(company.companyId, '1010');
    const pay = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/pay`,
      jsonRequest({ bankAccountId: bankId, date: '2026-07-01' }, headers),
    );
    expect(pay.status).toBe(200);
    const paid = (await pay.json()).data as RunRow;
    expect(paid.status).toBe('paid');
    const payTotals = await journalTotals(paid.journalEntryId!);
    expect(d(payTotals.debit).eq(payTotals.credit)).toBe(true);
    const payLines = await accountLineTotals(paid.journalEntryId!);
    const payable = payLines.find((l) => l.code === '2200')!;
    const cash = payLines.find((l) => l.code === '1010')!;
    expect(d(payable.debit).eq(approved.netTotal)).toBe(true);
    expect(d(cash.credit).eq(approved.netTotal)).toBe(true);

    // pay again blocked; void after pay blocked
    const payAgain = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/pay`,
      jsonRequest({ bankAccountId: bankId, date: '2026-07-01' }, headers),
    );
    expect(payAgain.status).toBe(409);
    const voidPaid = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/void`,
      jsonRequest({ reason: 'test' }, headers),
    );
    expect(voidPaid.status).toBe(409);
  }, 240_000);

  it('rejects a second run for the same month and handles concurrent creates', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await createEmployee(headers, { basicSalary: '300000.00' });

    const first = await createRun(headers, 2026, 7, '2026-07-31');
    expect(first.status).toBe('draft');

    const second = await requestApp(
      app(),
      '/api/v1/payroll/runs',
      jsonRequest({ year: 2026, month: 7, payDate: '2026-07-31' }, headers),
    );
    expect(second.status).toBe(409);

    // concurrent creates for a different month: exactly one wins
    const [a, b] = await Promise.all([
      requestApp(
        app(),
        '/api/v1/payroll/runs',
        jsonRequest({ year: 2026, month: 8, payDate: '2026-08-31' }, headers),
      ),
      requestApp(
        app(),
        '/api/v1/payroll/runs',
        jsonRequest({ year: 2026, month: 8, payDate: '2026-08-31' }, headers),
      ),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
  }, 180_000);

  it('rate changes with a later effective date do not alter earlier runs', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await createEmployee(headers, { basicSalary: '500000.00' });

    // run A: pay date before the new rates
    const runA = await createRun(headers, 2026, 9, '2026-09-30');
    const itemA = runA.items![0]!;
    const payeA = d(itemA.paye);
    expect(payeA.gt(0)).toBe(true); // 500k gross is inside the 8% band

    // insert a zero-PAYE rate effective after run A's pay date
    await query(
      `INSERT INTO statutory_rates (company_id, code, effective_from, config)
       VALUES ($1, 'PAYE', '2026-10-15', '{"bands":[{"over":0,"rate":0,"base":0}]}')`,
      [company.companyId],
    );

    // run B: pay date after the new rates -> PAYE = 0
    const runB = await createRun(headers, 2026, 10, '2026-10-31');
    const itemB = runB.items![0]!;
    expect(d(itemB.paye).eq(0)).toBe(true);

    // run A items are unchanged (persisted at generation)
    const refetched = await getRun(headers, runA.id);
    expect(d(refetched.items![0]!.paye).eq(payeA)).toBe(true);

    // cleanup so other companies/tests are unaffected is unnecessary:
    // the row is company-scoped.
  }, 180_000);

  it('excludes terminated employees from runs', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    const active = await createEmployee(headers, { basicSalary: '300000.00' });
    const termed = await createEmployee(headers, { basicSalary: '300000.00' });
    await requestApp(
      app(),
      `/api/v1/employees/${termed.id}/terminate`,
      jsonRequest({ date: '2026-01-15' }, headers),
    );
    // terminated mid-period: termination_date <= payDate -> excluded
    const run = await createRun(headers, 2026, 1, '2026-01-31');
    const ids = run.items!.map((i) => i.employeeId);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(termed.id);

    // a termination after the pay date keeps the employee in that run
    const termed2 = await createEmployee(headers, { basicSalary: '300000.00' });
    await requestApp(
      app(),
      `/api/v1/employees/${termed2.id}/terminate`,
      jsonRequest({ date: '2026-03-31' }, headers),
    );
    const run2 = await createRun(headers, 2026, 2, '2026-02-28');
    const ids2 = run2.items!.map((i) => i.employeeId);
    expect(ids2).toContain(termed2.id);
  }, 180_000);

  it('void reverses the journal and restores advances', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const bankId = await accountIdByCode(company.companyId, '1010');

    const employee = await createEmployee(headers, { basicSalary: '500000.00' });
    const advance = await createAdvance(headers, employee.id, '20000.00', '20000.00', bankId);

    const run = await createRun(headers, 2026, 11, '2026-11-30');
    await requestApp(app(), `/api/v1/payroll/runs/${run.id}/approve`, jsonRequest({}, headers));

    const mid = await query<{ recovered: string; status: string }>(
      `SELECT recovered::text, status FROM salary_advances WHERE id = $1`,
      [advance.id],
    );
    expect(d(mid.rows[0]!.recovered).eq(20000)).toBe(true);
    expect(mid.rows[0]!.status).toBe('recovered');

    const approved = await getRun(headers, run.id);
    const voidRes = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/void`,
      jsonRequest({ reason: 'Wrong period' }, headers),
    );
    expect(voidRes.status).toBe(200);
    const voided = (await voidRes.json()).data as RunRow;
    expect(voided.status).toBe('void');

    // reversal entry exists (linked via reverses_entry_id) and is balanced
    const revByLink = await query<{ id: string }>(
      `SELECT id FROM journal_entries WHERE reverses_entry_id = $1`,
      [approved.journalEntryId],
    );
    expect(revByLink.rows.length).toBe(1);
    const revTotals = await journalTotals(revByLink.rows[0]!.id);
    expect(d(revTotals.debit).eq(revTotals.credit)).toBe(true);

    // advance fully restored
    const restored = await query<{ recovered: string; status: string; outstanding: string }>(
      `SELECT recovered::text, status, (amount - recovered)::text AS outstanding
         FROM salary_advances WHERE id = $1`,
      [advance.id],
    );
    expect(d(restored.rows[0]!.recovered).eq(0)).toBe(true);
    expect(restored.rows[0]!.status).toBe('open');
    expect(d(restored.rows[0]!.outstanding).eq(20000)).toBe(true);
    const recoveries = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM payroll_advance_recoveries WHERE payroll_run_id = $1`,
      [run.id],
    );
    expect(recoveries.rows[0]!.count).toBe('0');
  }, 240_000);

  it('verifies net pay for 100 random employees and approves the run', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    // bulk-insert 100 employees with deterministic pseudo-random salaries
    const salaries: string[] = [];
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 100; i++) {
      salaries.push((100000 + Math.floor(rand() * 1900000)).toFixed(2));
    }
    const employeeIds = await pool.connect();
    try {
      await employeeIds.query('BEGIN');
      for (let i = 0; i < 100; i++) {
        await employeeIds.query(
          `INSERT INTO employees (company_id, employee_no, full_name, basic_salary)
           VALUES ($1, $2, $3, $4)`,
          [company.companyId, `FZ-${String(i).padStart(3, '0')}`, `Fuzz ${i}`, salaries[i]],
        );
      }
      await employeeIds.query('COMMIT');
    } catch (error) {
      await employeeIds.query('ROLLBACK');
      throw error;
    } finally {
      employeeIds.release();
    }

    const run = await createRun(headers, 2026, 12, '2026-12-31');
    expect(run.items).toHaveLength(100);

    let grossSum = new Decimal(0);
    let netSum = new Decimal(0);
    for (const item of run.items!) {
      const expectedNet = d(item.gross)
        .minus(item.nssfEmployee)
        .minus(item.paye)
        .minus(item.otherDeductions)
        .minus(item.advanceRecovery);
      expect(d(item.netPay).eq(expectedNet), `net for ${item.employeeNo}`).toBe(true);
      expect(d(item.taxableIncome).eq(d(item.gross).minus(item.nssfEmployee))).toBe(true);
      grossSum = grossSum.plus(item.gross);
      netSum = netSum.plus(item.netPay);
    }
    expect(d(run.grossTotal).eq(grossSum)).toBe(true);
    expect(d(run.netTotal).eq(netSum)).toBe(true);

    // approve the 100-employee run: journal must balance
    const approve = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/approve`,
      jsonRequest({}, headers),
    );
    expect(approve.status).toBe(200);
    const approved = (await approve.json()).data as RunRow;
    const totals = await journalTotals(approved.journalEntryId!);
    expect(d(totals.debit).eq(totals.credit)).toBe(true);
    expect(d(totals.debit).eq(d(approved.grossTotal).plus(approved.nssfEmployerTotal).plus(approved.sdlTotal).plus(approved.wcfTotal))).toBe(true);
  }, 300_000);

  it('supports patch item, recalculate, payslip and reports', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const employee = await createEmployee(headers, { basicSalary: '400000.00' });

    const run = await createRun(headers, 2026, 1, '2026-01-31');
    const item = run.items![0]!;

    // patch overtime + notes -> recompute
    const patch = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/items/${item.id}`,
      jsonRequest({ overtime: '20000.00', notes: 'Month end adjustment' }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(200);
    const refetched = await getRun(headers, run.id);
    const updated = refetched.items![0]!;
    expect(d(updated.overtime).eq(20000)).toBe(true);
    expect(d(updated.gross).eq(420000)).toBe(true);

    // recalculate is a no-op refresh on draft
    const recalc = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/recalculate`,
      jsonRequest({}, headers),
    );
    expect(recalc.status).toBe(200);

    // payslip
    const slip = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/payslips/${employee.id}`,
      { headers },
    );
    expect(slip.status).toBe(200);
    const slipBody = (await slip.json()).data as { item: ItemRow; run: { number: string } };
    expect(slipBody.item.employeeId).toBe(employee.id);
    expect(slipBody.run.number).toBe(run.number);

    // patch after approve -> 409
    await requestApp(app(), `/api/v1/payroll/runs/${run.id}/approve`, jsonRequest({}, headers));
    const latePatch = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/items/${item.id}`,
      jsonRequest({ overtime: '1.00' }, headers, 'PATCH'),
    );
    expect(latePatch.status).toBe(409);
    const lateRecalc = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/recalculate`,
      jsonRequest({}, headers),
    );
    expect(lateRecalc.status).toBe(409);

    // reports
    const register = await requestApp(
      app(),
      '/api/v1/payroll/reports/register?year=2026&month=1',
      { headers },
    );
    expect(register.status).toBe(200);
    const regBody = (await register.json()).data as {
      items: ItemRow[];
      totals: { gross: string; netPay: string };
    };
    expect(regBody.items).toHaveLength(1);
    expect(d(regBody.totals.gross).eq(420000)).toBe(true);

    const statutory = await requestApp(
      app(),
      '/api/v1/payroll/reports/statutory?year=2026&month=1',
      { headers },
    );
    expect(statutory.status).toBe(200);
    const statBody = (await statutory.json()).data as {
      totals: { paye: string; nssfTotal: string; sdl: string; wcf: string };
      byEmployee: Array<{ employeeId: string; paye: string }>;
    };
    // statutory report only counts approved/paid runs -> run is approved here
    expect(statBody.byEmployee).toHaveLength(1);
    const approvedRun = await getRun(headers, run.id);
    expect(
      d(statBody.totals.nssfTotal).eq(
        d(approvedRun.nssfEmployeeTotal).plus(approvedRun.nssfEmployerTotal),
      ),
    ).toBe(true);
    expect(d(statBody.totals.paye).eq(approvedRun.payeTotal)).toBe(true);

    // bad params
    const badPeriod = await requestApp(
      app(),
      '/api/v1/payroll/reports/register?year=2026&month=13',
      { headers },
    );
    expect(badPeriod.status).toBe(400);
  }, 240_000);

  it('enforces auth, roles and cross-company isolation', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const employee = await createEmployee(headers, { basicSalary: '300000.00' });
    const run = await createRun(headers, 2026, 2, '2026-02-28');

    // no token
    const noAuth = await requestApp(app(), '/api/v1/payroll/runs', jsonRequest({ year: 2026, month: 3, payDate: '2026-03-31' }));
    expect(noAuth.status).toBe(401);
    const noAuthEmp = await requestApp(app(), '/api/v1/employees', jsonRequest({ fullName: 'X' }));
    expect(noAuthEmp.status).toBe(401);

    // viewer cannot create runs/employees/advances
    const viewerHeaders = await memberHeaders(company.companyId, 'viewer');
    const viewerCreate = await requestApp(
      app(),
      '/api/v1/payroll/runs',
      jsonRequest({ year: 2026, month: 3, payDate: '2026-03-31' }, viewerHeaders),
    );
    expect(viewerCreate.status).toBe(403);
    const viewerEmp = await requestApp(
      app(),
      '/api/v1/employees',
      jsonRequest({ fullName: 'X' }, viewerHeaders),
    );
    expect(viewerEmp.status).toBe(403);
    const viewerAdv = await requestApp(
      app(),
      '/api/v1/salary-advances',
      jsonRequest({ employeeId: employee.id, amount: '1000', monthlyRecovery: '1000' }, viewerHeaders),
    );
    expect(viewerAdv.status).toBe(403);

    // data_entry cannot manage payroll either
    const deHeaders = await memberHeaders(company.companyId, 'data_entry');
    const deCreate = await requestApp(
      app(),
      '/api/v1/payroll/runs',
      jsonRequest({ year: 2026, month: 3, payDate: '2026-03-31' }, deHeaders),
    );
    expect(deCreate.status).toBe(403);

    // cross-company: run/employee/payslip all 404
    const other = await createTestCompany('owner');
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);
    for (const [method, path, body] of [
      ['GET', `/api/v1/payroll/runs/${run.id}`, undefined],
      ['GET', `/api/v1/employees/${employee.id}`, undefined],
      ['GET', `/api/v1/payroll/runs/${run.id}/payslips/${employee.id}`, undefined],
      ['GET', '/api/v1/payroll/runs?year=2026', undefined],
    ] as const) {
      const res = await requestApp(app(), path, {
        method,
        headers: otherHeaders,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (path.includes('?')) {
        // list endpoint returns 200 with empty data, not 404
        expect(res.status).toBe(200);
      } else {
        expect(res.status).toBe(404);
      }
    }
    const crossApprove = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/approve`,
      jsonRequest({}, otherHeaders),
    );
    expect(crossApprove.status).toBe(404);

    // validation: bad run body, bad advance, pay without bank account
    const badRun = await requestApp(
      app(),
      '/api/v1/payroll/runs',
      jsonRequest({ year: 2026, month: 13, payDate: '2026-03-31' }, headers),
    );
    expect(badRun.status).toBe(400);
    const badAdv = await requestApp(
      app(),
      '/api/v1/salary-advances',
      jsonRequest({ employeeId: employee.id, amount: '-5', monthlyRecovery: '100' }, headers),
    );
    expect(badAdv.status).toBe(400);
    const badPay = await requestApp(
      app(),
      `/api/v1/payroll/runs/${run.id}/pay`,
      jsonRequest({ date: '2026-02-28' }, headers),
    );
    // draft run cannot be paid -> 409 (checked before body bank validation? payRun validates body first)
    expect([400, 409]).toContain(badPay.status);
  }, 240_000);
});
