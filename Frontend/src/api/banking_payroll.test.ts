// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API, mockServer, ok } from '../test/msw';

vi.stubEnv('VITE_USE_MOCK', 'false');

// Multipart uploads are covered by a fetch-level stub inside the import test —
// jsdom FormData cannot be serialized by undici fetch for MSW interception.

const server = mockServer([]);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

async function mod() {
  return {
    accounting: await import('./accounting'),
    banking: await import('./banking'),
    payroll: await import('./payroll'),
    client: await import('./client'),
  };
}

const entryView = (over: Record<string, unknown> = {}) => ({
  id: 'je-1',
  entryNo: 'JE-0001',
  entryDate: '2026-12-01',
  memo: 'Manual adjustment',
  sourceType: 'manual',
  status: 'posted',
  totalDebit: '1000.00',
  totalCredit: '1000.00',
  createdBy: 'usr-1',
  createdAt: '2026-12-01T00:00:00Z',
  lines: [
    { id: 'jl-1', accountId: 'acc-1', accountCode: '1000', accountName: 'Bank', debit: '1000.00', credit: '0.00', description: 'in' },
    { id: 'jl-2', accountId: 'acc-2', accountCode: '4000', accountName: 'Sales', debit: '0.00', credit: '1000.00', description: 'out' },
  ],
  ...over,
});

const recSummary = (over: Record<string, unknown> = {}) => ({
  id: 'rec-1',
  companyId: 'comp-1',
  bankAccountId: 'ba-1',
  statementId: 'st-1',
  asOfDate: '2026-12-31',
  statementBalance: '5000.00',
  bookBalance: '4995.00',
  difference: '5.00',
  status: 'in_progress',
  clearedBalance: '4995.00',
  counts: { matchedItems: 2, unmatchedStatementLines: 1, outstandingLedgerLines: 3 },
  ...over,
});

describe('I5 — journals & ledger', () => {
  it('saveJournalEntry posts inputs to /journal-entries and maps the view', async () => {
    const { accounting } = await mod();
    let seen: Record<string, unknown> | null = null;
    let headers: Record<string, string> = {};
    server.use(
      http.post(`${API}/journal-entries`, async ({ request }) => {
        seen = (await request.json()) as Record<string, unknown>;
        headers = Object.fromEntries(request.headers.entries());
        return ok(entryView(), 201);
      }),
    );
    const saved = await accounting.saveJournalEntry('comp-1', {
      date: '2026-12-01',
      reference: 'ADJ-1',
      memo: 'Manual adjustment',
      lines: [
        { id: 'l1', accountId: 'acc-1', accountCode: '', accountName: '', description: 'in', debit: '1000.00', credit: '0.00' },
        { id: 'l2', accountId: 'acc-2', accountCode: '', accountName: '', description: 'out', debit: '0.00', credit: '1000.00' },
      ],
      postNow: true,
    });
    expect(seen).toMatchObject({ date: '2026-12-01' });
    const lines = seen!.lines as Array<Record<string, unknown>>;
    expect(lines[0]).toMatchObject({ account: 'acc-1', debit: '1000.00' });
    expect(saved.number).toBe('JE-0001');
    expect(saved.status).toBe('posted');
    expect(saved.lines).toHaveLength(2);
    expect(headers['x-company-id']).toBeTruthy();
    expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('surfaces backend UNBALANCED/PERIOD_LOCKED errors with requestId', async () => {
    const { accounting, client } = await mod();
    server.use(
      http.post(`${API}/journal-entries`, () =>
        HttpResponse.json(
          { error: { code: 'PERIOD_LOCKED', message: 'The accounting period is locked.', requestId: 'req-lock-1', layer: 'service', details: { period: '2026-11' } } },
          { status: 409 },
        ),
      ),
    );
    await expect(
      accounting.saveJournalEntry('comp-1', { date: '2026-11-15', lines: [] as never, postNow: true }),
    ).rejects.toMatchObject({ status: 409 });
    try {
      await accounting.saveJournalEntry('comp-1', { date: '2026-11-15', lines: [] as never, postNow: true });
    } catch (e) {
      expect((e as InstanceType<typeof client.ApiClientError>).payload.code).toBe('PERIOD_LOCKED');
      expect((e as InstanceType<typeof client.ApiClientError>).payload.requestId).toBe('req-lock-1');
    }
  });

  it('reverseJournalEntry posts to /journal-entries/:id/reverse', async () => {
    const { accounting } = await mod();
    let called = '';
    server.use(
      http.post(`${API}/journal-entries/je-1/reverse`, async ({ request }) => {
        called = request.url;
        const body = (await request.json()) as Record<string, unknown>;
        expect(body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        return ok(entryView({ id: 'je-2', entryNo: 'JE-0002', reversesEntryId: 'je-1' }), 201);
      }),
    );
    const rev = await accounting.reverseJournalEntry('je-1');
    expect(called).toContain('/journal-entries/je-1/reverse');
    expect(rev.number).toBe('JE-0002');
  });

  it('ledger returns API running balances verbatim across keyset pages', async () => {
    const { accounting } = await mod();
    const page1 = Array.from({ length: 500 }, (_, i) => ({
      id: `jl-${i}`, entryDate: '2026-01-01', entryNo: `JE-${i}`, memo: null,
      sourceType: 'manual', sourceId: 'je-1', description: `line ${i}`,
      debit: '10.00', credit: '0.00', runningBalance: (1000 + i * 10).toFixed(2),
    }));
    const page2 = [
      { id: 'jl-500', entryDate: '2026-01-02', entryNo: 'JE-500', memo: null, sourceType: 'manual',
        sourceId: 'je-1', description: 'last', debit: '10.00', credit: '0.00', runningBalance: '6000.00' },
    ];
    server.use(
      http.get(`${API}/ledger/accounts/acc-1`, ({ request }) => {
        const url = new URL(request.url);
        if (!url.searchParams.get('cursor')) {
          return HttpResponse.json({
            data: { account: { id: 'acc-1', code: '1000', name: 'Bank', type: 'asset' }, openingBalance: '1000.00', lines: page1, nextCursor: 'c2' },
            meta: { nextCursor: 'c2' },
          });
        }
        return HttpResponse.json({
          data: { account: { id: 'acc-1' }, openingBalance: '1000.00', lines: page2, nextCursor: null },
          meta: { nextCursor: null },
        });
      }),
    );
    const stmt = await accounting.getLedgerStatement({
      companyId: 'comp-1', entityType: 'account', entityId: 'acc-1',
    });
    expect(stmt.openingBalance).toBe('1000.00');
    expect(stmt.rows).toHaveLength(501);
    expect(stmt.rows[0].runningBalance).toBe('1000.00');
    expect(stmt.rows[250].runningBalance).toBe('3500.00');
    expect(stmt.closingBalance).toBe('6000.00');
    expect(stmt.rows[0].sourceNumber).toBe('JE-0');
  });
});

describe('I5 — statement import & reconciliation', () => {
  it('preview reports bad rows; re-import adds 0 rows and counts duplicates', async () => {
    const { banking } = await mod();
    // jsdom FormData can't be serialized by undici fetch — stub fetch for the
    // two multipart calls and assert method/url/headers/FormData fields directly.
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: FormData }> = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/bank/statements')) {
        calls.push({
          url,
          method: init?.method ?? 'GET',
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: init?.body as FormData,
        });
        const isPreview = url.includes('/preview');
        const payload = isPreview
          ? {
              headers: ['Date', 'Description', 'Amount'],
              mapping: { date: 0, description: 1, amount: 2 },
              mode: 'amount',
              totalRows: 4,
              rows: [
                { rowNumber: 2, date: '2026-01-01', description: 'A', reference: null, amount: '100.00', balance: null },
              ],
              errors: [
                { rowNumber: 3, message: 'Invalid amount' },
                { rowNumber: 4, message: 'Invalid amount' },
                { rowNumber: 5, message: 'Invalid date' },
              ],
            }
          : {
              statement: { id: 'st-2', bankAccountId: 'ba-1', periodStart: '2026-01-01', periodEnd: '2026-01-31', openingBalance: '0', closingBalance: '100' },
              imported: 0,
              skippedDuplicates: 4,
              failedRows: 3,
            };
        return new Response(JSON.stringify({ data: payload, meta: {} }), {
          status: isPreview ? 200 : 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return realFetch(input, init);
    });

    const csv = new File(['Date,Description,Amount\n2026-01-01,A,100\n'], 'st.csv', { type: 'text/csv' });
    const preview = await banking.previewBankStatementCsv(csv);
    expect(preview.errors).toHaveLength(3);
    expect(preview.totalRows).toBe(4);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toContain('/bank/statements/preview');
    expect(calls[0].headers['X-Company-Id']).toBeTruthy();
    expect(calls[0].headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[0].body.get('file')).toBeTruthy();

    const result = await banking.importBankStatementCsv(csv, {
      bankAccountId: 'ba-1',
      mapping: { date: 0, description: 1, reference: 2, debit: 3, credit: 4 },
      fileName: 'st.csv',
    });
    expect(result.imported).toBe(0);
    expect(result.skippedDuplicates).toBe(4);
    expect(result.failedRows).toBe(3);
    expect(calls[1].url).toContain('/bank/statements');
    expect(calls[1].url).not.toContain('/preview');
    expect(calls[1].body.get('bankAccountId')).toBe('ba-1');
    expect(JSON.parse(String(calls[1].body.get('mapping')))).toMatchObject({ date: 0, credit: 4 });
    vi.unstubAllGlobals();
  });

  it('getReconciliation composes summary + report + statement lines; API difference is authoritative', async () => {
    const { banking } = await mod();
    server.use(
      http.get(`${API}/bank/reconciliations/rec-1`, () => ok(recSummary())),
      http.get(`${API}/bank/reconciliations/rec-1/report`, () =>
        ok({
          reconciliation: recSummary(),
          reconciledItems: [
            { id: 'ri-1', journalLineId: 'jl-9', statementLineId: 'sl-9', entryNo: 'JE-9', entryDate: '2026-12-05', entryDescription: 'Receipt', debit: '100.00', credit: '0.00', statementDate: '2026-12-05', statementDescription: 'TISS', statementAmount: '100.00' },
          ],
          outstandingLines: [
            { journalLineId: 'jl-10', entryNo: 'JE-10', entryDate: '2026-12-06', description: 'Bank charge', debit: '0.00', credit: '50.00', signedAmount: '-50.00' },
          ],
        }),
      ),
      http.get(`${API}/bank-accounts/ba-1`, () =>
        ok({ id: 'ba-1', companyId: 'comp-1', accountId: 'acc-9', bankName: 'CRDB', accountName: 'Current', accountNumber: '0150', currency: 'TZS', isActive: true }),
      ),
      http.get(`${API}/bank/statements/st-1/lines`, () =>
        ok([
          { id: 'sl-9', companyId: 'comp-1', statementId: 'st-1', bankAccountId: 'ba-1', txnDate: '2026-12-05', description: 'TISS', reference: 'T-1', amount: '100.00', status: 'matched', matchedJournalLineId: 'jl-9' },
          { id: 'sl-10', companyId: 'comp-1', statementId: 'st-1', bankAccountId: 'ba-1', txnDate: '2026-12-07', description: 'Fee', reference: 'F-1', amount: '-50.00', status: 'unmatched', matchedJournalLineId: null },
        ]),
      ),
    );
    const session = await banking.getReconciliation('rec-1');
    expect(session.apiDifference).toBe('5.00');
    expect(session.apiClearedBalance).toBe('4995.00');
    expect(session.bankAccountName).toBe('Current');
    expect(session.statementLines).toHaveLength(2);
    expect(session.statementLines[0].cleared).toBe(true);
    const cleared = session.ledgerTransactions.find((t) => t.cleared);
    const outstanding = session.ledgerTransactions.find((t) => !t.cleared);
    expect(cleared?.reconItemId).toBe('ri-1');
    expect(cleared?.matchedStatementLineId).toBe('sl-9');
    expect(outstanding?.amount).toBe('-50.00');
  });

  it('match sends journalLineId; complete is blocked by backend at difference 5.00 and allowed at 0.00', async () => {
    const { banking, client } = await mod();
    let matchBody: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API}/bank/reconciliations/rec-1/match`, async ({ request }) => {
        matchBody = (await request.json()) as Record<string, unknown>;
        return ok(recSummary({ difference: '0.00', clearedBalance: '5000.00' }));
      }),
      http.post(`${API}/bank/reconciliations/rec-1/complete`, () =>
        HttpResponse.json(
          { error: { code: 'CONFLICT', message: 'The reconciliation difference must be exactly 0.00.', requestId: 'req-rec-1', layer: 'service', details: { difference: '5.00' } } },
          { status: 409 },
        ),
      ),
    );
    await banking.matchReconciliationLines('rec-1', 'sl-10', 'jl-10');
    expect(matchBody).toMatchObject({ statementLineId: 'sl-10', journalLineId: 'jl-10' });

    try {
      await banking.completeReconciliation('rec-1');
      expect.unreachable('should have thrown');
    } catch (e) {
      const err = e as InstanceType<typeof client.ApiClientError>;
      expect(err.status).toBe(409);
      expect(err.payload.code).toBe('CONFLICT');
      expect((err.payload.details as { difference: string }).difference).toBe('5.00');
    }

    server.resetHandlers();
    server.use(
      http.post(`${API}/bank/reconciliations/rec-1/complete`, () => ok(recSummary({ status: 'completed', difference: '0.00' }))),
    );
    const done = await banking.completeReconciliation('rec-1');
    expect(done.status).toBe('completed');
    expect(done.apiDifference).toBe('0.00');
  });
});

describe('I5 — payroll', () => {
  const runView = (over: Record<string, unknown> = {}) => ({
    id: 'run-1', companyId: 'comp-1', number: 'PR-2026-12', periodYear: 2026, periodMonth: 12,
    payDate: '2026-12-31', status: 'draft',
    grossTotal: '2000000.00', payeTotal: '200000.00', nssfEmployeeTotal: '200000.00',
    nssfEmployerTotal: '200000.00', sdlTotal: '70000.00', wcfTotal: '10000.00',
    advanceRecovered: '50000.00', netTotal: '1520000.00',
    items: [
      { id: 'pi-1', payrollRunId: 'run-1', employeeId: 'e-1', employeeNo: 'EMP-001', employeeName: 'Asha Juma', basic: '1000000.00', allowances: '0.00', overtime: '0.00', gross: '1000000.00', nssfEmployee: '100000.00', taxableIncome: '900000.00', paye: '100000.00', otherDeductions: '0.00', advanceRecovery: '50000.00', netPay: '750000.00', nssfEmployer: '100000.00', sdl: '35000.00', wcf: '5000.00', projectId: null, siteId: null, notes: null },
      { id: 'pi-2', payrollRunId: 'run-1', employeeId: 'e-2', employeeNo: 'EMP-002', employeeName: 'Baraka Mushi', basic: '1000000.00', allowances: '0.00', overtime: '0.00', gross: '1000000.00', nssfEmployee: '100000.00', taxableIncome: '900000.00', paye: '100000.00', otherDeductions: '0.00', advanceRecovery: '0.00', netPay: '800000.00', nssfEmployer: '100000.00', sdl: '35000.00', wcf: '5000.00', projectId: null, siteId: null, notes: null },
    ],
    ...over,
  });

  it('patchPayrollItem PATCHes one row; other employees stay unchanged', async () => {
    const { payroll } = await mod();
    const calls: string[] = [];
    server.use(
      http.patch(`${API}/payroll/runs/run-1/items/pi-1`, async ({ request }) => {
        calls.push(request.url);
        const body = (await request.json()) as Record<string, unknown>;
        expect(body).toEqual({ overtime: '50000.00', otherDeductions: '10000.00' });
        const updated = runView();
        (updated.items[0] as Record<string, unknown>).overtime = '50000.00';
        (updated.items[0] as Record<string, unknown>).netPay = '790000.00';
        return ok(updated);
      }),
    );
    const run = await payroll.patchPayrollItem('run-1', 'pi-1', { overtime: '50000.00', otherDeductions: '10000.00' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/payroll/runs/run-1/items/pi-1');
    const asha = run.lines.find((l) => l.employeeId === 'e-1');
    const baraka = run.lines.find((l) => l.employeeId === 'e-2');
    expect(asha?.overtime).toBe('50000.00');
    expect(asha?.netPay).toBe('790000.00');
    expect(baraka?.netPay).toBe('800000.00');
    expect(baraka?.overtime).toBe('0.00');
  });

  it('createPayrollRun maps period label to year/month/payDate', async () => {
    const { payroll } = await mod();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API}/payroll/runs`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ data: runView({ items: [] }), meta: {} }, { status: 201 });
      }),
    );
    const run = await payroll.createPayrollRun('comp-1', 'December 2026');
    expect(body).toMatchObject({ year: 2026, month: 12, payDate: '2026-12-31' });
    expect(run.periodLabel).toBe('December 2026');
    expect(run.payDate).toBe('2026-12-31');
  });

  it('approvePayrollRun hits /approve; hr_payroll 403 surfaces as FORBIDDEN', async () => {
    const { payroll, client } = await mod();
    server.use(
      http.post(`${API}/payroll/runs/run-1/approve`, () =>
        HttpResponse.json(
          { error: { code: 'FORBIDDEN', message: 'You do not have permission to approve payroll.', requestId: 'req-pay-1', layer: 'auth' } },
          { status: 403 },
        ),
      ),
    );
    try {
      await payroll.approvePayrollRun('run-1');
      expect.unreachable('should have thrown');
    } catch (e) {
      const err = e as InstanceType<typeof client.ApiClientError>;
      expect(err.status).toBe(403);
      expect(err.payload.code).toBe('FORBIDDEN');
    }
    server.resetHandlers();
    server.use(http.post(`${API}/payroll/runs/run-1/approve`, () => ok(runView({ status: 'approved' }))));
    const approved = await payroll.approvePayrollRun('run-1');
    expect(approved.status).toBe('approved');
  });

  it('markPayrollRunPaid sends bankAccountId + date to /pay', async () => {
    const { payroll } = await mod();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API}/payroll/runs/run-1/pay`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return ok(runView({ status: 'paid' }));
      }),
    );
    const run = await payroll.markPayrollRunPaid('run-1', { bankAccountId: 'ba-1', date: '2026-12-31' });
    expect(body).toEqual({ bankAccountId: 'ba-1', date: '2026-12-31' });
    expect(run.status).toBe('paid');
  });

  it('getPayslip returns server-computed line verbatim', async () => {
    const { payroll } = await mod();
    server.use(
      http.get(`${API}/payroll/runs/run-1/payslips/e-1`, () =>
        ok({
          run: { id: 'run-1', number: 'PR-2026-12', periodYear: 2026, periodMonth: 12, payDate: '2026-12-31', status: 'approved' },
          employee: { employeeNo: 'EMP-001', fullName: 'Asha Juma', tin: '123456789' },
          item: runView().items[0],
        }),
      ),
    );
    const slip = await payroll.getPayslip('run-1', 'e-1');
    expect(slip.line.netPay).toBe('750000.00');
    expect(slip.line.paye).toBe('100000.00');
    expect(slip.line.nssfEmployee).toBe('100000.00');
    expect(slip.employee.fullName).toBe('Asha Juma');
    expect(slip.run.number).toBe('PR-2026-12');
  });

  it('employees, advances and runs map backend views and paginate', async () => {
    const { payroll } = await mod();
    server.use(
      http.get(`${API}/employees`, () =>
        HttpResponse.json({
          data: [{ id: 'e-1', companyId: 'comp-1', employeeNo: 'EMP-001', fullName: 'Asha Juma', jobTitle: 'Mason', department: 'Site', basicSalary: '1000000.00', isActive: true }],
          meta: { nextCursor: null },
        }),
      ),
      http.get(`${API}/salary-advances`, () =>
        ok([{ id: 'adv-1', companyId: 'comp-1', employeeId: 'e-1', employeeName: 'Asha Juma', advanceDate: '2026-11-01', amount: '200000.00', recovered: '100000.00', outstanding: '100000.00', monthlyRecovery: '50000.00', status: 'active' }]),
      ),
      http.get(`${API}/payroll/runs`, () =>
        HttpResponse.json({ data: [runView({ items: undefined })], meta: { nextCursor: null } }),
      ),
    );
    const [emps, advances, runs] = await Promise.all([
      payroll.listEmployees('comp-1'),
      payroll.listAdvances('comp-1'),
      payroll.listPayrollRuns('comp-1'),
    ]);
    expect(emps[0].fullName).toBe('Asha Juma');
    expect(emps[0].roleTitle).toBe('Mason');
    expect(advances[0].balanceRemaining).toBe('100000.00');
    expect(advances[0].status).toBe('active');
    expect(runs[0].periodLabel).toBe('December 2026');
    expect(runs[0].totalNet).toBe('1520000.00');
  });

  it('supports draft journal lifecycle (create draft, patch, post, delete) and void/reversed status mapping', async () => {
    const { accounting, banking, payroll } = await mod();
    const { journalViewToJournalEntry } = await import('./mappers');

    expect(journalViewToJournalEntry(entryView({ status: 'void', reversedById: null })).status).toBe('void');
    expect(journalViewToJournalEntry(entryView({ status: 'void', reversedById: 'je-rev' })).status).toBe('reversed');
    expect(journalViewToJournalEntry(entryView({ status: 'draft' })).status).toBe('draft');

    const calls: string[] = [];
    server.use(
      http.post(`${API}/journal-entries`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`POST /journal-entries?status=${String(body.status)}`);
        return ok(entryView({ id: 'je-draft', status: 'draft' }), 201);
      }),
      http.patch(`${API}/journal-entries/je-draft`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`PATCH /journal-entries/je-draft (${String(body.memo)})`);
        return ok(entryView({ id: 'je-draft', status: 'draft', memo: String(body.memo) }));
      }),
      http.post(`${API}/journal-entries/je-draft/post`, () => {
        calls.push('POST /journal-entries/je-draft/post');
        return ok(entryView({ id: 'je-draft', status: 'posted' }));
      }),
      http.delete(`${API}/journal-entries/je-draft`, () => {
        calls.push('DELETE /journal-entries/je-draft');
        return ok(null);
      }),
      http.post(`${API}/bank-transfers/trf-1/void`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`POST /bank-transfers/trf-1/void (${String(body.reason)})`);
        return ok({
          id: 'trf-1',
          companyId: 'comp-1',
          number: 'TRF-0001',
          fromAccountId: 'ba-1',
          toAccountId: 'ba-2',
          transferDate: '2026-12-01',
          amount: '500.00',
          fee: '0.00',
          reference: null,
          status: 'void',
        });
      }),
      http.delete(`${API}/payroll/runs/run-1`, () => {
        calls.push('DELETE /payroll/runs/run-1');
        return ok(null);
      }),
    );

    const draft = await accounting.saveJournalEntry('comp-1', {
      date: '2026-12-01',
      memo: 'Initial draft',
      lines: [
        { id: 'l1', accountId: 'acc-1', accountCode: '', accountName: '', description: 'in', debit: '1000.00', credit: '0.00' },
        { id: 'l2', accountId: 'acc-2', accountCode: '', accountName: '', description: 'out', debit: '0.00', credit: '1000.00' },
      ],
      postNow: false,
    });
    expect(draft.status).toBe('draft');

    const posted = await accounting.saveJournalEntry('comp-1', {
      id: 'je-draft',
      date: '2026-12-01',
      memo: 'Edited draft',
      lines: [
        { id: 'l1', accountId: 'acc-1', accountCode: '', accountName: '', description: 'in', debit: '1000.00', credit: '0.00' },
        { id: 'l2', accountId: 'acc-2', accountCode: '', accountName: '', description: 'out', debit: '0.00', credit: '1000.00' },
      ],
      postNow: true,
    });
    expect(posted.status).toBe('posted');

    await accounting.deleteJournalEntry('je-draft');
    const voidedTrf = await banking.voidBankTransfer('trf-1', 'Duplicate transfer');
    expect(voidedTrf.status).toBe('void');
    await payroll.deletePayrollRun('run-1');

    expect(calls).toEqual([
      'POST /journal-entries?status=draft',
      'PATCH /journal-entries/je-draft (Edited draft)',
      'POST /journal-entries/je-draft/post',
      'DELETE /journal-entries/je-draft',
      'POST /bank-transfers/trf-1/void (Duplicate transfer)',
      'DELETE /payroll/runs/run-1',
    ]);
  });
});
