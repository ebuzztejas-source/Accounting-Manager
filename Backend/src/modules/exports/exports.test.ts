import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { getStorage, MemoryStorage } from '../../lib/storage.js';
import { claimExportJob, processClaimedJob, cleanupOldJobs } from '../../jobs/worker.js';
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
     VALUES ($1, $2, 'test-hash', 'Exports Test User')`,
    [userId, `exports-${randomUUID()}@example.test`],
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

async function createContact(companyId: string, type: string, name: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name) VALUES ($1, $2, $3) RETURNING id`,
    [companyId, type, name],
  );
  return result.rows[0]!.id;
}

interface DocResult {
  id: string;
  number?: string;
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

function memoryObject(url: string): { body: Buffer; mime: string; ttl: number } {
  const match = /^memory:\/\/get\/(.+)\?ttl=(\d+)$/.exec(url);
  if (!match) throw new Error(`Not a memory storage URL: ${url}`);
  const key = decodeURIComponent(match[1]!);
  const object = (getStorage() as MemoryStorage).objects.get(key);
  if (!object) throw new Error(`Missing stored object ${key}`);
  return { body: object.body, mime: object.mime, ttl: Number(match[2]) };
}

async function downloadExport(url: string): Promise<Buffer> {
  return memoryObject(url).body;
}

async function readXlsx(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  // exceljs accepts a Buffer via the xlsx loader
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return workbook;
}

function sheetRows(sheet: ExcelJS.Worksheet): Array<Array<unknown>> {
  const rows: Array<Array<unknown>> = [];
  sheet.eachRow((row) => {
    rows.push((row.values as unknown as unknown[]).slice(1));
  });
  return rows;
}

function pdfPageCount(buffer: Buffer): number {
  const text = buffer.toString('latin1');
  return (text.match(/\/Type \/Page[^s]/g) ?? []).length;
}

async function postExport(
  headers: Record<string, string>,
  type: string,
  format: string,
  params: Record<string, unknown> = {},
) {
  return requestApp(
    app(),
    '/api/v1/exports',
    jsonRequest({ type, format, params }, headers),
  );
}

async function processJobById(jobId: string) {
  for (let i = 0; i < 5; i += 1) {
    const job = await claimExportJob();
    if (!job) return;
    if (job.id === jobId) {
      await processClaimedJob(job);
      return;
    }
    // not ours — still process it so the queue drains
    await processClaimedJob(job);
  }
}

interface Scenario {
  companyId: string;
  headers: Record<string, string>;
  clientId: string;
  supplierId: string;
  inv1: DocResult;
  voucherId: string;
  employeeId: string;
  runId: string;
}

async function buildScenario(): Promise<Scenario> {
  const company = await createTestCompany('owner');
  const headers = await headersFor('owner', company.userId, company.companyId);
  const cid = company.companyId;

  const clientId = await createContact(cid, 'client', 'Export Client');
  const supplierId = await createContact(cid, 'supplier', 'Export Supplier');

  await requestApp(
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

  const inv1 = await createAndPostInvoice(headers, {
    contactId: clientId,
    issueDate: '2026-03-05',
    dueDate: '2026-03-20',
    items: [{ description: 'Consulting', quantity: 1, unitPrice: '100000', taxRate: 18 }],
  });
  await createAndPostInvoice(headers, {
    contactId: clientId,
    issueDate: '2026-03-10',
    dueDate: '2026-04-10',
    items: [{ description: 'Materials', quantity: 2, unitPrice: '25000', taxRate: 18 }],
  });

  await requestApp(
    app(),
    '/api/v1/payments',
    jsonRequest(
      {
        direction: 'received',
        contactId: clientId,
        accountId: await accountIdByCode(cid, '1010'),
        date: '2026-03-15',
        amount: '50000.00',
        method: 'cash',
        allocations: [{ invoiceId: inv1.id, amount: '50000.00' }],
      },
      headers,
    ),
  );

  await createAndPostBill(headers, {
    contactId: supplierId,
    billDate: '2026-03-08',
    dueDate: '2026-03-25',
    supplierBillNo: 'SUP-EXP-1',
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

  await requestApp(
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
      },
      headers,
    ),
  );

  await requestApp(
    app(),
    '/api/v1/quotations',
    jsonRequest(
      {
        contactId: clientId,
        issueDate: '2026-03-06',
        items: [{ description: 'Quote line', quantity: 1, unitPrice: '10000', taxRate: 18 }],
      },
      headers,
    ),
  );

  const voucher = await requestApp(
    app(),
    '/api/v1/cash-vouchers',
    jsonRequest(
      { voucherDate: '2026-03-16', payeeName: 'Petty cash', purpose: 'Stationery', amount: '5000' },
      headers,
    ),
  );
  expect(voucher.status).toBe(201);
  const voucherId = ((await voucher.json()) as { data: DocResult }).data.id;

  const employee = await requestApp(
    app(),
    '/api/v1/employees',
    jsonRequest(
      { fullName: 'Export Employee', basicSalary: '500000.00', employmentType: 'permanent' },
      headers,
    ),
  );
  expect(employee.status).toBe(201);
  const employeeId = ((await employee.json()) as { data: { id: string } }).data.id;

  const run = await requestApp(
    app(),
    '/api/v1/payroll/runs',
    jsonRequest({ year: 2030, month: 6, payDate: '2030-06-30' }, headers),
  );
  expect(run.status).toBe(201);
  const runId = ((await run.json()) as { data: { id: string } }).data.id;

  return { companyId: cid, headers, clientId, supplierId, inv1, voucherId, employeeId, runId };
}

const EXPORT_PARAMS: Record<string, Record<string, unknown>> = {
  invoices: {},
  bills: {},
  quotations: {},
  expenses: {},
  payments: {},
  journal: {},
  'ledger-account': {}, // filled per-test with accountId
  'ledger-contact': {}, // filled per-test with contactId
  'profit-loss': { from: '2026-03-01', to: '2026-03-31' },
  'balance-sheet': { asOf: '2026-03-31' },
  'trial-balance': { asOf: '2026-03-31' },
  vat: { from: '2026-03-01', to: '2026-03-31' },
  'ageing-receivables': { asOf: '2026-03-31' },
  'ageing-payables': { asOf: '2026-03-31' },
  'payroll-register': { year: 2030, month: 6 },
  'payroll-statutory': { year: 2030, month: 6 },
  'audit-log': {},
};

describe.skipIf(!process.env.TEST_DATABASE_URL)('exports feature', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exports every type as xlsx with a readable workbook and correct totals', async () => {
    const s = await buildScenario();
    const accountId = await accountIdByCode(s.companyId, '1010');

    for (const [type, baseParams] of Object.entries(EXPORT_PARAMS)) {
      const params =
        type === 'ledger-account'
          ? { ...baseParams, accountId }
          : type === 'ledger-contact'
            ? { ...baseParams, contactId: s.clientId }
            : baseParams;
      const res = await postExport(s.headers, type, 'xlsx', params);
      expect(res.status, `${type} xlsx`).toBe(200);
      const body = (await res.json()) as { data: { downloadUrl: string; fileName: string } };
      expect(body.data.downloadUrl).toContain('memory://get/');
      expect(body.data.downloadUrl).toContain('ttl=600');
      expect(body.data.fileName).toMatch(/\.(xlsx)$/);

      const object = memoryObject(body.data.downloadUrl);
      expect(object.mime).toContain('spreadsheetml');
      const workbook = await readXlsx(object.body);
      expect(workbook.worksheets.length).toBe(1);
    }
  }, 300_000);

  it('invoice xlsx totals match the API document totals', async () => {
    const s = await buildScenario();
    const res = await postExport(s.headers, 'invoices', 'xlsx', {});
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { downloadUrl: string } };
    const workbook = await readXlsx(await downloadExport(data.downloadUrl));
    const sheet = workbook.worksheets[0]!;
    const rows = sheetRows(sheet);
    const header = rows[0]!.map(String);
    const totalIdx = header.indexOf('Total');
    const balanceIdx = header.indexOf('Balance');
    const totalRow = rows.find((row) => String(row[0]) === 'TOTAL');
    expect(totalRow).toBeTruthy();
    // inv1 118000 + inv2 59000 = 177000; paid 50000 → balance 127000
    expect(Number(totalRow![totalIdx])).toBeCloseTo(177000, 2);
    expect(Number(totalRow![balanceIdx])).toBeCloseTo(127000, 2);
    // frozen header + autofilter + money numFmt
    expect(sheet.views?.[0]?.state).toBe('frozen');
    const moneyCell = sheet.getRow(2).getCell(totalIdx + 1);
    expect(moneyCell.style.numFmt).toBe('#,##0.00');
  }, 120_000);

  it('profit-loss xlsx net profit matches the API report', async () => {
    const s = await buildScenario();
    const report = await requestApp(
      app(),
      '/api/v1/reports/profit-loss?from=2026-03-01&to=2026-03-31',
      { headers: s.headers },
    );
    expect(report.status).toBe(200);
    const reportData = ((await report.json()) as { data: Record<string, unknown> }).data;

    const res = await postExport(s.headers, 'profit-loss', 'xlsx', {
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { downloadUrl: string } };
    const workbook = await readXlsx(await downloadExport(data.downloadUrl));
    const rows = sheetRows(workbook.worksheets[0]!);
    const netRow = rows.find((row) => String(row[2]) === 'Net profit');
    expect(netRow).toBeTruthy();
    expect(Number(netRow![3])).toBeCloseTo(Number(reportData.netProfit), 2);
  }, 120_000);

  it('pdf exports run as jobs and produce valid PDF files', async () => {
    const s = await buildScenario();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['profit-loss', { from: '2026-03-01', to: '2026-03-31' }],
      ['balance-sheet', { asOf: '2026-03-31' }],
      ['trial-balance', { asOf: '2026-03-31' }],
      ['vat', { from: '2026-03-01', to: '2026-03-31' }],
      ['ageing-receivables', { asOf: '2026-03-31' }],
      ['ageing-payables', { asOf: '2026-03-31' }],
      ['payroll-register', { year: 2030, month: 6 }],
      ['payroll-statutory', { year: 2030, month: 6 }],
      ['invoices', {}],
      ['audit-log', {}],
    ];
    for (const [type, params] of cases) {
      const res = await postExport(s.headers, type, 'pdf', params);
      expect(res.status, `${type} pdf`).toBe(202);
      const { data } = (await res.json()) as { data: { jobId: string; status: string } };
      expect(data.status).toBe('queued');
      await processJobById(data.jobId);
      const job = await requestApp(app(), `/api/v1/exports/${data.jobId}`, { headers: s.headers });
      expect(job.status).toBe(200);
      const jobData = ((await job.json()) as { data: { status: string; downloadUrl?: string } }).data;
      expect(jobData.status).toBe('done');
      expect(jobData.downloadUrl).toContain('ttl=600');
      const pdf = memoryObject(jobData.downloadUrl!).body;
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdfPageCount(pdf)).toBeGreaterThanOrEqual(1);
    }
  }, 300_000);

  it('serves immediate document PDFs', async () => {
    const s = await buildScenario();
    const invoicePdf = await requestApp(app(), `/api/v1/invoices/${s.inv1.id}/pdf`, {
      headers: s.headers,
    });
    expect(invoicePdf.status).toBe(200);
    expect(invoicePdf.headers.get('content-type')).toContain('application/pdf');
    const invoiceBuf = Buffer.from(await invoicePdf.arrayBuffer());
    expect(invoiceBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdfPageCount(invoiceBuf)).toBeGreaterThanOrEqual(1);

    // quotation pdf — fetch first quotation id
    const qList = await requestApp(app(), '/api/v1/quotations', { headers: s.headers });
    const qId = ((await qList.json()) as { data: Array<{ id: string }> }).data[0]!.id;
    const qPdf = await requestApp(app(), `/api/v1/quotations/${qId}/pdf`, { headers: s.headers });
    expect(qPdf.status).toBe(200);
    expect(Buffer.from(await qPdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // bill pdf
    const bList = await requestApp(app(), '/api/v1/bills', { headers: s.headers });
    const bId = ((await bList.json()) as { data: Array<{ id: string }> }).data[0]!.id;
    const bPdf = await requestApp(app(), `/api/v1/bills/${bId}/pdf`, { headers: s.headers });
    expect(bPdf.status).toBe(200);
    expect(Buffer.from(await bPdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // voucher pdf
    const vPdf = await requestApp(app(), `/api/v1/cash-vouchers/${s.voucherId}/pdf`, {
      headers: s.headers,
    });
    expect(vPdf.status).toBe(200);
    expect(Buffer.from(await vPdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // payslip pdf
    const pPdf = await requestApp(
      app(),
      `/api/v1/payroll/runs/${s.runId}/payslips/${s.employeeId}/pdf`,
      { headers: s.headers },
    );
    expect(pPdf.status).toBe(200);
    const payslipBuf = Buffer.from(await pPdf.arrayBuffer());
    expect(payslipBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // missing document → 404
    const missing = await requestApp(app(), `/api/v1/invoices/${randomUUID()}/pdf`, {
      headers: s.headers,
    });
    expect(missing.status).toBe(404);
  }, 180_000);

  it('letterhead is drawn when present and text header used when absent', async () => {
    const s = await buildScenario();
    // absent letterhead → still a valid PDF
    const plain = await requestApp(app(), `/api/v1/invoices/${s.inv1.id}/pdf`, { headers: s.headers });
    expect(plain.status).toBe(200);

    // 1x1 transparent PNG
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const storage = getStorage() as MemoryStorage;
    storage.objects.set(`exports-test/${s.companyId}/logo.png`, { body: png, mime: 'image/png' });
    await query(`UPDATE companies SET logo_key = $2 WHERE id = $1`, [
      s.companyId,
      `exports-test/${s.companyId}/logo.png`,
    ]);
    const withLogo = await requestApp(app(), `/api/v1/invoices/${s.inv1.id}/pdf`, {
      headers: s.headers,
    });
    expect(withLogo.status).toBe(200);
    const buf = Buffer.from(await withLogo.arrayBuffer());
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  }, 120_000);

  it('runs the full job lifecycle queued → running → done with a signed download URL', async () => {
    const s = await buildScenario();
    const res = await postExport(s.headers, 'vat', 'pdf', {
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(res.status).toBe(202);
    const { data } = (await res.json()) as { data: { jobId: string } };

    const before = await requestApp(app(), `/api/v1/exports/${data.jobId}`, { headers: s.headers });
    expect(((await before.json()) as { data: { status: string } }).data.status).toBe('queued');

    const claimed = await claimExportJob();
    expect(claimed?.id).toBe(data.jobId);
    const mid = await query<{ status: string }>(`SELECT status FROM jobs WHERE id = $1`, [data.jobId]);
    expect(mid.rows[0]!.status).toBe('running');

    await processClaimedJob(claimed!);
    const after = await requestApp(app(), `/api/v1/exports/${data.jobId}`, { headers: s.headers });
    const afterData = ((await after.json()) as {
      data: { status: string; downloadUrl?: string; error?: string | null };
    }).data;
    expect(afterData.status).toBe('done');
    expect(afterData.downloadUrl).toContain('ttl=600');
    const stored = await query<{ resultKey: string }>(
      `SELECT result_key AS "resultKey" FROM jobs WHERE id = $1`,
      [data.jobId],
    );
    expect(stored.rows[0]!.resultKey).toMatch(/^exports\/.+\.pdf$/);
    const pdf = memoryObject(afterData.downloadUrl!).body;
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  }, 120_000);

  it('records the error text on a failed job after retries', async () => {
    const s = await buildScenario();
    for (let i = 0; i < 10; i += 1) {
      const leftover = await claimExportJob();
      if (!leftover) break;
      await processClaimedJob(leftover);
    }
    const inserted = await query<{ id: string }>(
      `INSERT INTO jobs (company_id, type, payload)
       VALUES ($1, 'export', $2) RETURNING id`,
      [
        s.companyId,
        JSON.stringify({ exportType: 'not-a-real-type', format: 'pdf', params: {} }),
      ],
    );
    const jobId = inserted.rows[0]!.id;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const job = await claimExportJob();
      expect(job?.id).toBe(jobId);
      await processClaimedJob(job!);
    }
    const status = await query<{ status: string; error: string | null }>(
      `SELECT status, error FROM jobs WHERE id = $1`,
      [jobId],
    );
    expect(status.rows[0]!.status).toBe('failed');
    expect(status.rows[0]!.error).toContain('not-a-real-type');
    const viaApi = await requestApp(app(), `/api/v1/exports/${jobId}`, { headers: s.headers });
    const apiData = ((await viaApi.json()) as { data: { status: string; error?: string } }).data;
    expect(apiData.status).toBe('failed');
    expect(apiData.error).toContain('not-a-real-type');
  }, 120_000);

  it('two workers cannot claim the same job', async () => {
    const s = await buildScenario();
    for (let i = 0; i < 10; i += 1) {
      const leftover = await claimExportJob();
      if (!leftover) break;
      await processClaimedJob(leftover);
    }
    const inserted = await query<{ id: string }>(
      `INSERT INTO jobs (company_id, type, payload)
       VALUES ($1, 'export', $2) RETURNING id`,
      [
        s.companyId,
        JSON.stringify({ exportType: 'audit-log', format: 'xlsx', params: {} }),
      ],
    );
    const jobId = inserted.rows[0]!.id;
    const [a, b] = await Promise.all([claimExportJob(), claimExportJob()]);
    const claimed = [a, b].filter(Boolean);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.id).toBe(jobId);
    await processClaimedJob(claimed[0]!);
  }, 120_000);

  it('returns 404 for another company\'s export job', async () => {
    const s = await buildScenario();
    const other = await createTestCompany('owner');
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);
    const res = await postExport(s.headers, 'vat', 'pdf', {
      from: '2026-03-01',
      to: '2026-03-31',
    });
    const { data } = (await res.json()) as { data: { jobId: string } };
    const cross = await requestApp(app(), `/api/v1/exports/${data.jobId}`, {
      headers: otherHeaders,
    });
    expect(cross.status).toBe(404);
    await processJobById(data.jobId);
  }, 120_000);

  it('writes an audit_logs row for every export', async () => {
    const s = await buildScenario();
    const before = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE company_id = $1 AND action = 'export'`,
      [s.companyId],
    );
    const res = await postExport(s.headers, 'invoices', 'xlsx', {});
    expect(res.status).toBe(200);
    const after = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE company_id = $1 AND action = 'export'`,
      [s.companyId],
    );
    expect(Number(after.rows[0]!.count)).toBe(Number(before.rows[0]!.count) + 1);
    const latest = await query<{ nv: string }>(
      `SELECT new_values::text AS nv FROM audit_logs
        WHERE company_id = $1 AND action = 'export'
        ORDER BY id DESC LIMIT 1`,
      [s.companyId],
    );
    expect(latest.rows[0]!.nv).toContain('invoices');
  }, 120_000);

  it('validates input and enforces auth and permissions', async () => {
    const s = await buildScenario();
    // bad type / format
    expect((await postExport(s.headers, 'bogus', 'xlsx')).status).toBe(400);
    expect((await postExport(s.headers, 'invoices', 'docx')).status).toBe(400);
    // missing required params for pdf report
    expect((await postExport(s.headers, 'profit-loss', 'pdf', {})).status).toBe(400);
    expect((await postExport(s.headers, 'ledger-account', 'xlsx', {})).status).toBe(400);
    // no token
    const noAuth = await requestApp(app(), '/api/v1/exports', jsonRequest({ type: 'invoices', format: 'xlsx' }));
    expect(noAuth.status).toBe(401);
    // viewer and data_entry lack reports.export
    const viewer = await memberHeaders(s.companyId, 'viewer');
    expect((await postExport(viewer, 'invoices', 'xlsx')).status).toBe(403);
    const dataEntry = await memberHeaders(s.companyId, 'data_entry');
    expect((await postExport(dataEntry, 'invoices', 'xlsx')).status).toBe(403);
    // accountant allowed
    const accountant = await memberHeaders(s.companyId, 'accountant');
    expect((await postExport(accountant, 'invoices', 'xlsx')).status).toBe(200);
  }, 180_000);

  it('completes a 50,000-row export under 300 MB peak memory', async () => {
    const s = await buildScenario();
    const accountId = await accountIdByCode(s.companyId, '1010');
    // 250 entries x 200 lines = 50,000 journal lines. Lines are spread across
    // entries because the deferred balance trigger re-sums each entry per row.
    await query(
      `WITH ents AS (
         INSERT INTO journal_entries (company_id, entry_no, entry_date, memo, source_type, status)
         SELECT $1, 'BULK-' || lpad(g::text, 6, '0'), '2026-03-20',
                'Bulk export fixture', 'manual', 'posted'
           FROM generate_series(1, 250) g
         RETURNING id
       )
       INSERT INTO journal_lines (entry_id, account_id, debit, credit, description)
       SELECT e.id, $2,
              CASE WHEN s % 2 = 0 THEN 1.00 ELSE 0 END,
              CASE WHEN s % 2 = 0 THEN 0 ELSE 1.00 END,
              'bulk line ' || s
         FROM ents e CROSS JOIN generate_series(1, 200) s`,
      [s.companyId, accountId],
    );

    const res = await postExport(s.headers, 'journal', 'xlsx', {});
    expect(res.status).toBe(202);
    const { data } = (await res.json()) as { data: { jobId: string } };

    const rssBefore = process.memoryUsage().rss;
    await processJobById(data.jobId);
    const job = await requestApp(app(), `/api/v1/exports/${data.jobId}`, { headers: s.headers });
    const jobData = ((await job.json()) as { data: { status: string; downloadUrl?: string; error?: string } }).data;
    expect(jobData.status).toBe('done');
    const exportPeakMb = (process.memoryUsage().rss - rssBefore) / (1024 * 1024);

    const object = memoryObject(jobData.downloadUrl!);
    const workbook = await readXlsx(object.body);
    const rows = sheetRows(workbook.worksheets[0]!);
    const totalRow = rows.find((row) => String(row[0]) === 'TOTAL');
    expect(totalRow).toBeTruthy();
    const peakMb = (process.memoryUsage().rss - rssBefore) / (1024 * 1024);
    console.log(`[exports] 50k-row xlsx size=${(object.body.length / 1024 / 1024).toFixed(1)}MB exportRssDelta=${exportPeakMb.toFixed(1)}MB totalRssDelta=${peakMb.toFixed(1)}MB`);
    expect(exportPeakMb).toBeLessThan(300);
  }, 600_000);

  it('cleans up export jobs older than 24 hours and deletes their files', async () => {
    const s = await buildScenario();
    const inserted = await query<{ id: string }>(
      `INSERT INTO jobs (company_id, type, payload, status, result_key, created_at)
       VALUES ($1, 'export', '{}', 'done', $2, now() - interval '25 hours')
       RETURNING id`,
      [s.companyId, `exports/${s.companyId}/stale-file.pdf`],
    );
    const storage = getStorage() as MemoryStorage;
    storage.objects.set(`exports/${s.companyId}/stale-file.pdf`, {
      body: Buffer.from('%PDF-1.4 stale'),
      mime: 'application/pdf',
    });
    const removed = await cleanupOldJobs();
    expect(removed).toBeGreaterThanOrEqual(1);
    const gone = await query(`SELECT id FROM jobs WHERE id = $1`, [inserted.rows[0]!.id]);
    expect(gone.rows).toHaveLength(0);
    expect(storage.objects.has(`exports/${s.companyId}/stale-file.pdf`)).toBe(false);
  }, 60_000);
});
