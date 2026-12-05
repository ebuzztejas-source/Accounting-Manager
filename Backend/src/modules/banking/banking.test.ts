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

async function csvUpload(
  path: string,
  headers: Record<string, string>,
  csv: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'statement.csv');
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return requestApp(app(), path, { method: 'POST', headers, body: form });
}

interface BankAccountRow {
  id: string;
  accountId: string;
  bankName: string;
  accountName: string;
}

async function seededBankAccount(companyId: string): Promise<BankAccountRow> {
  const result = await query<BankAccountRow>(
    `SELECT id, account_id AS "accountId", bank_name AS "bankName",
            account_name AS "accountName"
       FROM bank_accounts WHERE company_id = $1 ORDER BY created_at LIMIT 1`,
    [companyId],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Seeded bank account missing');
  return row;
}

async function createBankAccountViaApi(
  headers: Record<string, string>,
  bankName = 'CRDB',
  accountName = 'Operating',
): Promise<BankAccountRow> {
  const res = await requestApp(
    app(),
    '/api/v1/bank-accounts',
    jsonRequest({ bankName, accountName, accountNumber: '123456' }, headers),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data as BankAccountRow;
}

async function accountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND code = $2`,
    [companyId, code],
  );
  return result.rows[0]!.id;
}

async function journalLineId(
  companyId: string,
  accountId: string,
  debit: string,
): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT jl.id FROM journal_lines jl
       JOIN journal_entries e ON e.id = jl.entry_id
      WHERE jl.company_id = $1 AND jl.account_id = $2
        AND jl.debit = $3::numeric AND e.status = 'posted'
      ORDER BY jl.entry_date DESC LIMIT 1`,
    [companyId, accountId, debit],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error(`No journal line found for debit ${debit}`);
  return id;
}

async function postManualJournal(
  headers: Record<string, string>,
  date: string,
  memo: string,
  bankAccountId: string,
  bankDebit: string | null,
  bankCredit: string | null,
  otherAccountId: string,
  otherAmount: string,
  otherIsDebit: boolean,
): Promise<void> {
  const bankLine: Record<string, unknown> = { account: bankAccountId };
  if (bankDebit) bankLine.debit = bankDebit;
  if (bankCredit) bankLine.credit = bankCredit;
  const otherLine: Record<string, unknown> = { account: otherAccountId };
  if (otherIsDebit) otherLine.debit = otherAmount;
  else otherLine.credit = otherAmount;
  const res = await requestApp(
    app(),
    '/api/v1/journal-entries',
    jsonRequest(
      { date, memo, lines: [bankLine, otherLine] },
      headers,
    ),
  );
  expect(res.status).toBe(201);
}

const DEBIT_CREDIT_CSV = `Date,Description,Reference,Debit,Credit
2026-02-01,Customer payment,DEP-1,,1000.00
2026-02-03,Deposit received,DEP-2,,500.00
2026-02-05,Supplier payment,WD-1,200.00,
2026-02-06,Bank service charge,,25.00,
not-a-date,Broken row,XX,10.00,
`;

const SIGNED_CSV = `Txn Date,Narrative,Ref,Amount,Balance
01/02/2026,Opening float,,1000.00,1000.00
02/02/2026,Card purchase,POS-9,-250.50,749.50
03/02/2026,Interest credit,,12.25,761.75
`;

describe.skipIf(!process.env.TEST_DATABASE_URL)('banking feature', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a bank account with a ledger account and patches it', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);

    const created = await createBankAccountViaApi(headers, 'NMB', 'Payroll');
    expect(created.id).toBeTruthy();
    expect(created.accountId).toBeTruthy();

    const ledger = await query<{ type: string; subtype: string; isSystem: boolean }>(
      `SELECT type, subtype, is_system AS "isSystem" FROM accounts WHERE id = $1`,
      [created.accountId],
    );
    expect(ledger.rows[0]).toMatchObject({ type: 'asset', subtype: 'bank', isSystem: false });

    const dup = await requestApp(
      app(),
      '/api/v1/bank-accounts',
      jsonRequest({ bankName: 'X', accountName: 'Y', accountId: created.accountId }, headers),
    );
    expect(dup.status).toBe(409);

    const patch = await requestApp(
      app(),
      `/api/v1/bank-accounts/${created.id}`,
      jsonRequest({ accountNumber: '999', isActive: false }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(200);
    const patched = (await patch.json()).data;
    expect(patched.accountNumber).toBe('999');
    expect(patched.isActive).toBe(false);

    const list = await requestApp(app(), '/api/v1/bank-accounts?isActive=false', {
      headers,
    });
    expect(list.status).toBe(200);
    const rows = (await list.json()).data as BankAccountRow[];
    expect(rows.some((row) => row.id === created.id)).toBe(true);
  });

  it('posts a balanced three-line transfer and rejects same-account transfers', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const from = await seededBankAccount(owner.companyId);
    const to = await createBankAccountViaApi(headers);

    const same = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest({ from: from.id, to: from.id, amount: '10', date: '2026-02-10' }, headers),
    );
    expect(same.status).toBe(400);

    const res = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest(
        {
          from: from.id,
          to: to.id,
          amount: '1000.00',
          fee: '25.00',
          date: '2026-02-10',
          reference: 'TRF-TEST',
        },
        headers,
      ),
    );
    expect(res.status).toBe(201);
    const transfer = (await res.json()).data;
    expect(transfer.number).toMatch(/^TRF-\d{4}-\d{5}$/);
    expect(transfer.journalEntryId).toBeTruthy();

    const lines = await query<{ accountId: string; debit: string; credit: string }>(
      `SELECT account_id AS "accountId", debit::text AS debit, credit::text AS credit
         FROM journal_lines WHERE entry_id = $1 ORDER BY debit DESC`,
      [transfer.journalEntryId],
    );
    expect(lines.rows).toHaveLength(3);
    const byAccount = new Map(lines.rows.map((l) => [l.accountId, l]));
    expect(byAccount.get(to.accountId)?.debit).toBe('1000.00');
    const chargesId = await accountIdByCode(owner.companyId, '6140');
    expect(byAccount.get(chargesId)?.debit).toBe('25.00');
    expect(byAccount.get(from.accountId)?.credit).toBe('1025.00');

    const register = await requestApp(app(), `/api/v1/bank-accounts/${to.id}/register`, {
      headers,
    });
    expect(register.status).toBe(200);
    const regBody = await register.json();
    expect(regBody.data.some((l: { debit: string }) => l.debit === '1000.00')).toBe(true);
  });

  it('rejects transfers for roles without post_document and validates input', async () => {
    const owner = await createTestCompany('owner');
    const entry = await createTestCompany('data_entry');
    // give data_entry membership in owner's company
    await query(
      `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, 'data_entry')`,
      [owner.companyId, entry.userId],
    );
    const deHeaders = await headersFor('data_entry', entry.userId, owner.companyId);
    const ownerHeaders = await headersFor('owner', owner.userId, owner.companyId);
    const ba = await seededBankAccount(owner.companyId);

    const forbidden = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest(
        { from: ba.id, to: ba.id, amount: '1', date: '2026-02-10' },
        deHeaders,
      ),
    );
    expect(forbidden.status).toBe(403);

    const badAmount = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest({ from: ba.id, to: randomUUID(), amount: '-5', date: '2026-02-10' }, ownerHeaders),
    );
    expect(badAmount.status).toBe(400);

    const noAuth = await requestApp(
      app(),
      '/api/v1/bank-transfers',
      jsonRequest({ from: ba.id, to: ba.id, amount: '1', date: '2026-02-10' }),
    );
    expect(noAuth.status).toBe(401);
  });

  it('previews CSV with debit/credit columns and reports bad rows', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);

    const res = await csvUpload('/api/v1/bank/statements/preview', headers, DEBIT_CREDIT_CSV);
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    expect(data.mode).toBe('debit_credit');
    expect(data.totalRows).toBe(5);
    expect(data.rows).toHaveLength(4);
    expect(data.rows[0]).toMatchObject({
      date: '2026-02-01',
      amount: '1000.00',
      reference: 'DEP-1',
    });
    expect(data.rows[2]).toMatchObject({ date: '2026-02-05', amount: '-200.00' });
    expect(data.errors).toHaveLength(1);
    expect(data.errors[0].rowNumber).toBe(6);
  });

  it('previews CSV with a signed amount column', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);

    const res = await csvUpload('/api/v1/bank/statements/preview', headers, SIGNED_CSV);
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    expect(data.mode).toBe('amount');
    expect(data.rows).toHaveLength(3);
    expect(data.rows[0]).toMatchObject({ date: '2026-02-01', amount: '1000.00' });
    expect(data.rows[1]).toMatchObject({ date: '2026-02-02', amount: '-250.50' });
    expect(data.rows[2]).toMatchObject({ date: '2026-02-03', amount: '12.25' });
    expect(data.errors).toHaveLength(0);
  });

  it('imports a statement, lists lines and skips duplicates on re-import', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const ba = await seededBankAccount(owner.companyId);

    const res = await csvUpload('/api/v1/bank/statements', headers, DEBIT_CREDIT_CSV, {
      bankAccountId: ba.id,
      periodStart: '2026-02-01',
      periodEnd: '2026-02-06',
      openingBalance: '0',
      closingBalance: '1275.00',
    });
    expect(res.status).toBe(201);
    const first = (await res.json()).data;
    expect(first.imported).toBe(4);
    expect(first.failedRows).toBe(1);
    expect(first.skippedDuplicates).toBe(0);
    expect(first.statement.bankAccountId).toBe(ba.id);

    const again = await csvUpload('/api/v1/bank/statements', headers, DEBIT_CREDIT_CSV, {
      bankAccountId: ba.id,
    });
    expect(again.status).toBe(201);
    const second = (await again.json()).data;
    expect(second.imported).toBe(0);
    expect(second.skippedDuplicates).toBe(4);

    const lines = await requestApp(
      app(),
      `/api/v1/bank/statements/${first.statement.id}/lines`,
      { headers },
    );
    expect(lines.status).toBe(200);
    const lineRows = (await lines.json()).data;
    expect(lineRows).toHaveLength(4);
    expect(lineRows.every((l: { status: string }) => l.status === 'unmatched')).toBe(true);

    const unmatchedOnly = await requestApp(
      app(),
      `/api/v1/bank/statements/${first.statement.id}/lines?status=matched`,
      { headers },
    );
    expect((await unmatchedOnly.json()).data).toHaveLength(0);
  });

  it('reconciles: match, unmatch, adjust, complete, report and freeze', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const ba = await seededBankAccount(owner.companyId);
    const incomeId = await accountIdByCode(owner.companyId, '4100');
    const expenseId = await accountIdByCode(owner.companyId, '5000');

    await postManualJournal(headers, '2026-02-01', 'DEP-1 customer', ba.accountId, '1000.00', null, incomeId, '1000.00', false);
    await postManualJournal(headers, '2026-02-03', 'DEP-2 deposit', ba.accountId, '500.00', null, incomeId, '500.00', false);
    await postManualJournal(headers, '2026-02-05', 'WD-1 supplier', ba.accountId, null, '200.00', expenseId, '200.00', true);

    const importRes = await csvUpload('/api/v1/bank/statements', headers, DEBIT_CREDIT_CSV, {
      bankAccountId: ba.id,
    });
    const statement = (await importRes.json()).data.statement;

    const recRes = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        {
          bankAccountId: ba.id,
          statementId: statement.id,
          asOfDate: '2026-02-28',
          statementBalance: '1275.00',
        },
        headers,
      ),
    );
    expect(recRes.status).toBe(201);
    const rec = (await recRes.json()).data;
    expect(rec.status).toBe('in_progress');
    expect(rec.clearedBalance).toBe('0.00');
    expect(rec.difference).toBe('1275.00');

    // cannot complete while difference is non-zero
    const earlyComplete = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/complete`,
      jsonRequest({}, headers),
    );
    expect(earlyComplete.status).toBe(409);

    const suggestions = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/suggestions`,
      { headers },
    );
    expect(suggestions.status).toBe(200);
    const sugBody = (await suggestions.json()).data;
    const dep1 = sugBody.suggestions.find(
      (s: { amount: string }) => s.amount === '1000.00',
    );
    expect(dep1).toBeTruthy();
    expect(dep1.candidates[0].score).toBeGreaterThanOrEqual(90);
    const jlDep1 = await journalLineId(owner.companyId, ba.accountId, '1000.00');
    expect(dep1.candidates[0].journalLineId).toBe(jlDep1);

    // manual match then unmatch then re-match
    const slDep1 = await statementLineIdFor(statement.id, 'DEP-1');
    const matchRes = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/match`,
      jsonRequest({ statementLineId: slDep1, journalLineId: jlDep1 }, headers),
    );
    expect(matchRes.status).toBe(200);
    const matchedSummary = (await matchRes.json()).data;
    expect(matchedSummary.clearedBalance).toBe('1000.00');

    const itemId = await query<{ id: string }>(
      `SELECT id FROM bank_reconciliation_items WHERE reconciliation_id = $1`,
      [rec.id],
    ).then((r) => r.rows[0]!.id);
    const unmatch = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/match/${itemId}`,
      { method: 'DELETE', headers },
    );
    expect(unmatch.status).toBe(200);
    expect((await unmatch.json()).data.clearedBalance).toBe('0.00');

    await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/match`,
      jsonRequest({ statementLineId: slDep1, journalLineId: jlDep1 }, headers),
    );

    // match DEP-2 and WD-1 manually
    const jlDep2 = await journalLineId(owner.companyId, ba.accountId, '500.00');
    const jlWd1 = await query<{ id: string }>(
      `SELECT jl.id FROM journal_lines jl
         JOIN journal_entries e ON e.id = jl.entry_id
        WHERE jl.company_id = $1 AND jl.account_id = $2 AND jl.credit = '200.00'::numeric
          AND e.status = 'posted' ORDER BY jl.entry_date DESC LIMIT 1`,
      [owner.companyId, ba.accountId],
    ).then((r) => r.rows[0]!.id);
    for (const [ref, jl] of [
      ['DEP-2', jlDep2],
      ['WD-1', jlWd1],
    ] as const) {
      const sl = await statementLineIdFor(statement.id, ref);
      const res = await requestApp(
        app(),
        `/api/v1/bank/reconciliations/${rec.id}/match`,
        jsonRequest({ statementLineId: sl, journalLineId: jl }, headers),
      );
      expect(res.status).toBe(200);
    }

    // bank charge has no ledger line -> adjustment posts and matches
    const slCharge = await statementLineIdFor(statement.id, null, '2026-02-06');
    const adj = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/adjustments`,
      jsonRequest({ statementLineId: slCharge, description: 'Bank service charge' }, headers),
    );
    expect(adj.status).toBe(200);
    const adjSummary = (await adj.json()).data;
    expect(adjSummary.clearedBalance).toBe('1275.00');

    const journalCount = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM journal_entries
        WHERE company_id = $1 AND source_type = 'bank_adjustment'`,
      [owner.companyId],
    );
    expect(journalCount.rows[0]?.count).toBe('1');
    const adjLines = await query<{ debit: string; credit: string; accountId: string }>(
      `SELECT jl.debit::text AS debit, jl.credit::text AS credit, jl.account_id AS "accountId"
         FROM journal_lines jl JOIN journal_entries e ON e.id = jl.entry_id
        WHERE e.company_id = $1 AND e.source_type = 'bank_adjustment'`,
      [owner.companyId],
    );
    expect(adjLines.rows).toHaveLength(2);
    const chargesId = await accountIdByCode(owner.companyId, '6140');
    expect(adjLines.rows.some((l) => l.accountId === chargesId && l.debit === '25.00')).toBe(true);
    expect(adjLines.rows.some((l) => l.accountId === ba.accountId && l.credit === '25.00')).toBe(true);

    const complete = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/complete`,
      jsonRequest({}, headers),
    );
    expect(complete.status).toBe(200);
    expect((await complete.json()).data.status).toBe('completed');

    const again = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/complete`,
      jsonRequest({}, headers),
    );
    expect(again.status).toBe(409);

    const editAfterComplete = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/match`,
      jsonRequest(
        { statementLineId: slDep1, journalLineId: jlDep2 },
        headers,
      ),
    );
    expect(editAfterComplete.status).toBe(409);

    const report = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/report`,
      { headers },
    );
    expect(report.status).toBe(200);
    const reportBody = (await report.json()).data;
    expect(reportBody.reconciledItems).toHaveLength(4);
    expect(reportBody.reconciliation.status).toBe('completed');
    expect(reportBody.outstandingLines).toHaveLength(0);
  }, 120_000);

  it('blocks a journal line from being reconciled in two reconciliations', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const ba = await seededBankAccount(owner.companyId);
    const incomeId = await accountIdByCode(owner.companyId, '4100');

    await postManualJournal(headers, '2026-02-10', 'Single receipt', ba.accountId, '300.00', null, incomeId, '300.00', false);
    const jl = await journalLineId(owner.companyId, ba.accountId, '300.00');

    const csv = `Date,Description,Reference,Debit,Credit\n2026-02-10,Receipt,RC-1,,300.00\n`;
    const importRes = await csvUpload('/api/v1/bank/statements', headers, csv, {
      bankAccountId: ba.id,
    });
    const statement = (await importRes.json()).data.statement;
    const sl = await statementLineIdFor(statement.id, 'RC-1');

    const rec1 = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, statementId: statement.id, asOfDate: '2026-02-28', statementBalance: '300.00' },
        headers,
      ),
    );
    const rec1Body = (await rec1.json()).data;
    const m1 = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec1Body.id}/match`,
      jsonRequest({ statementLineId: sl, journalLineId: jl }, headers),
    );
    expect(m1.status).toBe(200);

    const rec2 = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, statementId: statement.id, asOfDate: '2026-02-28', statementBalance: '300.00' },
        headers,
      ),
    );
    const rec2Body = (await rec2.json()).data;
    // different statement line needed; create a second statement line via another import
    const csv2 = `Date,Description,Reference,Debit,Credit\n2026-02-11,Receipt two,RC-2,,300.00\n`;
    const import2 = await csvUpload('/api/v1/bank/statements', headers, csv2, {
      bankAccountId: ba.id,
    });
    const statement2 = (await import2.json()).data.statement;
    // rec2 points at statement2 so RC-2 line is in scope
    const rec2b = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, statementId: statement2.id, asOfDate: '2026-02-28', statementBalance: '300.00' },
        headers,
      ),
    );
    const rec2Body2 = (await rec2b.json()).data;
    const sl2 = await statementLineIdFor(statement2.id, 'RC-2');
    const m2 = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec2Body2.id}/match`,
      jsonRequest({ statementLineId: sl2, journalLineId: jl }, headers),
    );
    expect(m2.status).toBe(409);
    void rec2Body;
  }, 120_000);

  it('auto-matches the right ledger line in a 30-row scenario', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const ba = await seededBankAccount(owner.companyId);
    const incomeId = await accountIdByCode(owner.companyId, '4100');

    // 30 balanced journal entries hitting the bank account, amounts 101..130
    await query(
      `WITH src AS (SELECT g FROM generate_series(1, 30) AS g),
            e AS (
              INSERT INTO journal_entries (company_id, entry_no, entry_date, memo, source_type)
              SELECT $1, 'JEB-' || lpad(g::text, 4, '0'), DATE '2026-03-01' + (g % 5), 'Bulk ' || g, 'manual'
                FROM src
              RETURNING id, entry_no
            )
       INSERT INTO journal_lines (entry_id, account_id, debit, credit, description)
       SELECT e.id, $2::uuid, (100 + substring(e.entry_no from 5)::int)::numeric, 0,
              'Payment REF-' || substring(e.entry_no from 5)
         FROM e
       UNION ALL
       SELECT e.id, $3::uuid, 0, (100 + substring(e.entry_no from 5)::int)::numeric,
              'Income REF-' || substring(e.entry_no from 5)
         FROM e`,
      [owner.companyId, ba.accountId, incomeId],
    );

    const csvLines = ['Date,Description,Reference,Debit,Credit'];
    for (let i = 1; i <= 30; i += 1) {
      const ref = `REF-${String(i).padStart(4, '0')}`;
      const day = String(1 + (i % 5)).padStart(2, '0');
      csvLines.push(`2026-03-${day},Bank item,${ref},,${100 + i}.00`);
    }
    const importRes = await csvUpload('/api/v1/bank/statements', headers, csvLines.join('\n'), {
      bankAccountId: ba.id,
    });
    expect(importRes.status).toBe(201);
    const statement = (await importRes.json()).data.statement;

    const recRes = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, statementId: statement.id, asOfDate: '2026-03-31', statementBalance: '3465.00' },
        headers,
      ),
    );
    const rec = (await recRes.json()).data;

    const sugRes = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/suggestions`,
      { headers },
    );
    const sugBody = (await sugRes.json()).data;
    expect(sugBody.suggestions).toHaveLength(30);
    for (const sug of sugBody.suggestions) {
      expect(sug.candidates[0].score).toBeGreaterThanOrEqual(90);
    }

    const auto = await requestApp(
      app(),
      `/api/v1/bank/reconciliations/${rec.id}/suggestions?autoApply=true`,
      { headers },
    );
    const autoBody = (await auto.json()).data;
    expect(autoBody.applied).toBe(30);

    const after = await requestApp(app(), `/api/v1/bank/reconciliations/${rec.id}`, { headers });
    const afterBody = (await after.json()).data;
    expect(afterBody.clearedBalance).toBe('3465.00');
    expect(afterBody.difference).toBe('0.00');
  }, 120_000);

  it('returns 404 for another company\'s records and validates input', async () => {
    const owner = await createTestCompany('owner');
    const other = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);
    const ba = await seededBankAccount(owner.companyId);

    const foreignRec = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, asOfDate: '2026-02-28', statementBalance: '0' },
        otherHeaders,
      ),
    );
    expect(foreignRec.status).toBe(404);

    const foreignGet = await requestApp(app(), `/api/v1/bank-accounts/${ba.id}`, {
      headers: otherHeaders,
    });
    expect(foreignGet.status).toBe(404);

    const badBalance = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: ba.id, asOfDate: '2026-02-28', statementBalance: 'abc' },
        headers,
      ),
    );
    expect(badBalance.status).toBe(400);

    const missingBank = await requestApp(
      app(),
      '/api/v1/bank/reconciliations',
      jsonRequest(
        { bankAccountId: randomUUID(), asOfDate: '2026-02-28', statementBalance: '0' },
        headers,
      ),
    );
    expect(missingBank.status).toBe(404);
  });
});

async function statementLineIdFor(
  statementId: string,
  reference: string | null,
  txnDate?: string,
): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM bank_statement_lines
      WHERE statement_id = $1
        AND ($2::text IS NULL OR reference = $2)
        AND ($3::date IS NULL OR txn_date = $3::date)
      ORDER BY txn_date LIMIT 1`,
    [statementId, reference, txnDate ?? null],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error(`Statement line not found for ${reference ?? txnDate}`);
  return id;
}
