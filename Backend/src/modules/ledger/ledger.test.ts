import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Decimal from 'decimal.js';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query, withTx } from '../../db.js';
import { postJournal } from '../../lib/posting.js';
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

async function accountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND code = $2`,
    [companyId, code],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error(`account ${code} missing`);
  return id;
}

function balancedLines(debitAccount: string, creditAccount: string, amount: string) {
  return [
    { account: debitAccount, debit: amount },
    { account: creditAccount, credit: amount },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('ledger feature', () => {
  it('posts a balanced manual journal entry and reads it back with account names', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const created = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          memo: 'Cash sale',
          lines: balancedLines(cash, sales, '250.50'),
        },
        headers,
      ),
    );
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.data.entryNo).toMatch(/^JE-\d{4}-\d{5}$/);

    const fetched = await requestApp(app(), `/api/v1/journal-entries/${body.data.entryId}`, {
      headers,
    });
    expect(fetched.status).toBe(200);
    const detail = await fetched.json();
    expect(detail.data.lines).toHaveLength(2);
    expect(detail.data.lines[0].accountName).toBeTruthy();
    expect(detail.data.sourceType).toBe('manual');
  });

  it('rejects unbalanced entries with UNBALANCED and both totals', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const res = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: [
            { account: cash, debit: '100.00' },
            { account: sales, credit: '90.00' },
          ],
        },
        headers,
      ),
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe('UNBALANCED');
    expect(body.error.details.debit).toBe('100.00');
    expect(body.error.details.credit).toBe('90.00');
  });

  it('rejects one-sided, zero and both-sided lines', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const oneSided = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        { date: '2026-01-15', lines: [{ account: cash, debit: '10.00' }] },
        headers,
      ),
    );
    expect(oneSided.status).toBe(400);

    const zeroLine = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: [
            { account: cash, debit: '0.00' },
            { account: sales, credit: '10.00' },
          ],
        },
        headers,
      ),
    );
    expect(zeroLine.status).toBe(400);

    const bothSides = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: [
            { account: cash, debit: '10.00', credit: '5.00' },
            { account: sales, credit: '10.00' },
          ],
        },
        headers,
      ),
    );
    expect(bothSides.status).toBe(400);
  });

  it('returns PERIOD_LOCKED for entries on or before the lock date', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    await query(`UPDATE companies SET lock_date = '2026-01-31' WHERE id = $1`, [
      company.companyId,
    ]);

    const locked = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: balancedLines(cash, sales, '10.00'),
        },
        headers,
      ),
    );
    expect(locked.status).toBe(422);
    expect((await locked.json()).error.code).toBe('PERIOD_LOCKED');

    const open = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-02-01',
          lines: balancedLines(cash, sales, '10.00'),
        },
        headers,
      ),
    );
    expect(open.status).toBe(201);
  });

  it('reverses an entry so balances net to zero and blocks double reversal', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const created = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: balancedLines(cash, sales, '75.25'),
        },
        headers,
      ),
    );
    const { entryId } = (await created.json()).data;

    const reversed = await requestApp(
      app(),
      `/api/v1/journal-entries/${entryId}/reverse`,
      jsonRequest({ date: '2026-01-20', reason: 'Booked in error' }, headers),
    );
    expect(reversed.status).toBe(201);
    const reversal = (await reversed.json()).data;
    expect(reversal.reversedEntryId).toBe(entryId);

    const detail = await requestApp(app(), `/api/v1/journal-entries/${entryId}`, { headers });
    expect((await detail.json()).data.status).toBe('void');

    const cashBalance = await query<{ balance: string }>(
      `SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS balance
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.company_id = $1 AND l.account_id = $2 AND e.status = 'posted'`,
      [company.companyId, cash],
    );
    expect(new Decimal(cashBalance.rows[0]?.balance ?? '0').toFixed(2)).toBe('0.00');

    const again = await requestApp(
      app(),
      `/api/v1/journal-entries/${entryId}/reverse`,
      jsonRequest({ date: '2026-01-21', reason: 'again' }, headers),
    );
    expect(again.status).toBe(409);
  });

  it('computes running balances equal to manual calculation over 200 random lines', { timeout: 60_000 }, async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const target = await accountIdByCode(company.companyId, '1010');
    const other = await accountIdByCode(company.companyId, '4000');

    const rng = mulberry32(42);
    const amounts: string[] = [];
    await withTx({ requestId: randomUUID(), userId: company.userId }, async (client) => {
      for (let i = 0; i < 200; i += 1) {
        const amount = new Decimal(rng() * 1000 + 1).toFixed(2);
        amounts.push(amount);
        const debitTarget = rng() > 0.5;
        await postJournal(client, {
          companyId: company.companyId,
          date: `2026-02-${String((i % 28) + 1).padStart(2, '0')}`,
          memo: `random ${i}`,
          sourceType: 'manual',
          userId: company.userId,
          lines: debitTarget
            ? [
                { account: target, debit: amount },
                { account: other, credit: amount },
              ]
            : [
                { account: target, credit: amount },
                { account: other, debit: amount },
              ],
        });
      }
    });

    // manual expectation from raw rows
    const raw = await query<{ debit: string; credit: string }>(
      `SELECT l.debit::text AS debit, l.credit::text AS credit
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.company_id = $1 AND l.account_id = $2 AND e.status = 'posted'
        ORDER BY l.entry_date, l.id`,
      [company.companyId, target],
    );
    let running = new Decimal(0);
    const expected = raw.rows.map((row) => {
      running = running.plus(row.debit).minus(row.credit);
      return running.toFixed(2);
    });
    expect(expected).toHaveLength(200);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url = `/api/v1/ledger/accounts/${target}?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = await requestApp(app(), url, { headers });
      expect(page.status).toBe(200);
      const body = await page.json();
      for (const line of body.data.lines) seen.push(line.runningBalance);
      cursor = body.meta.nextCursor;
    } while (cursor);
    expect(seen).toEqual(expected);
  });

  it('assigns 20 unique sequential entry numbers under 20 parallel posts', { timeout: 60_000 }, async () => {
    const company = await createTestCompany('owner');
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        withTx({ requestId: randomUUID(), userId: company.userId }, (client) =>
          postJournal(client, {
            companyId: company.companyId,
            date: '2026-03-01',
            memo: `parallel ${i}`,
            sourceType: 'manual',
            userId: company.userId,
            lines: balancedLines(cash, sales, '1.00'),
          }),
        ),
      ),
    );
    const numbers = results.map((r) => r.entryNo);
    expect(new Set(numbers).size).toBe(20);
    const suffixes = numbers.map((n) => Number(n.split('-').at(-1))).sort((a, b) => a - b);
    expect(suffixes).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('rejects an account belonging to another company', async () => {
    const companyA = await createTestCompany('owner');
    const companyB = await createTestCompany('owner');
    const headersA = await headersFor('owner', companyA.userId, companyA.companyId);
    const foreignCash = await accountIdByCode(companyB.companyId, '1010');
    const salesA = await accountIdByCode(companyA.companyId, '4000');

    const res = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-01-15',
          lines: balancedLines(foreignCash, salesA, '10.00'),
        },
        headersA,
      ),
    );
    expect(res.status).toBe(404);
  });

  it('keeps the trial balance balanced after 1,000 random entries', { timeout: 180_000 }, async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const expenses = await accountIdByCode(company.companyId, '6900');

    // 1,000 random balanced entries inserted set-based (same journal rules:
    // balanced lines per entry, unique entry numbers, deferred balance check).
    await withTx({ requestId: randomUUID(), userId: company.userId }, async (client) => {
      await query(
        `INSERT INTO journal_entries (company_id, entry_no, entry_date, memo, source_type, created_by)
         SELECT $1, 'JE-BULK-' || lpad(g::text, 6, '0'),
                DATE '2026-04-01' + ((g * 37) % 28), 'bulk ' || g, 'manual', $2
           FROM generate_series(1, 1000) g`,
        [company.companyId, company.userId],
        client,
      );
      await query(
        `WITH ents AS (
           SELECT e.id, (random() * 5000 + 0.01)::numeric(18,2) AS amt
             FROM journal_entries e
            WHERE e.company_id = $1 AND e.entry_no LIKE 'JE-BULK-%'
         )
         INSERT INTO journal_lines (entry_id, account_id, debit, credit)
         SELECT id, $2::uuid, amt, 0 FROM ents
         UNION ALL
         SELECT id, $3::uuid, 0, amt FROM ents`,
        [company.companyId, expenses, cash],
        client,
      );
    });

    const res = await requestApp(app(), '/api/v1/reports/trial-balance?asOf=2026-12-31', {
      headers,
    });
    expect(res.status).toBe(200);
    const report = await res.json();
    expect(report.data.isBalanced).toBe(true);
    expect(report.data.totals.debit).toBe(report.data.totals.credit);
  });

  it('blocks UPDATE and DELETE on journal_lines at the database level', async () => {
    const company = await createTestCompany('owner');
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    await withTx({ requestId: randomUUID(), userId: company.userId }, (client) =>
      postJournal(client, {
        companyId: company.companyId,
        date: '2026-01-15',
        sourceType: 'manual',
        userId: company.userId,
        lines: balancedLines(cash, sales, '5.00'),
      }),
    );
    const line = await query<{ id: string }>(
      `SELECT id FROM journal_lines WHERE company_id = $1 LIMIT 1`,
      [company.companyId],
    );
    const lineId = line.rows[0]?.id;
    expect(lineId).toBeTruthy();

    await expect(
      query(`UPDATE journal_lines SET debit = 999 WHERE id = $1`, [lineId]),
    ).rejects.toMatchObject({ code: 'P0001' });
    await expect(query(`DELETE FROM journal_lines WHERE id = $1`, [lineId])).rejects.toMatchObject({
      code: 'P0001',
    });
  });

  it('posts opening balances with the difference going to OPENING_EQUITY', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const equipment = await accountIdByCode(company.companyId, '1500');

    const res = await requestApp(
      app(),
      '/api/v1/opening-balances',
      jsonRequest(
        {
          date: '2026-01-01',
          lines: [
            { account: cash, debit: '5000.00' },
            { account: equipment, debit: '3000.00' },
          ],
        },
        headers,
      ),
    );
    expect(res.status).toBe(201);
    const { entryId } = (await res.json()).data;

    const detail = await requestApp(app(), `/api/v1/journal-entries/${entryId}`, { headers });
    const data = await detail.json();
    expect(data.data.sourceType).toBe('opening');
    const equityLine = data.data.lines.find(
      (l: { accountCode: string }) => l.accountCode === '3900',
    );
    expect(equityLine.credit).toBe('8000.00');
  });

  it('returns the stored response for a repeated Idempotency-Key and 409 on body mismatch', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    const body = {
      date: '2026-01-15',
      lines: balancedLines(cash, sales, '12.00'),
    };
    const idem = { ...headers, 'Idempotency-Key': `test-${randomUUID()}` };

    const first = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(body, idem));
    const second = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(body, idem));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((await second.json()).data.entryId).toBe((await first.json()).data.entryId);

    const mismatch = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest({ ...body, memo: 'different' }, idem),
    );
    expect(mismatch.status).toBe(409);
  });

  it('enforces auth, roles and tenant isolation', async () => {
    const company = await createTestCompany('owner');
    const viewer = await createTestCompany('viewer');
    // move viewer user into the same company? createTestCompany makes own company.
    // Use owner headers for happy path checks and viewer's own company for role checks.
    const ownerHeaders = await headersFor('owner', company.userId, company.companyId);
    const viewerHeaders = await headersFor('viewer', viewer.userId, viewer.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    const body = {
      date: '2026-01-15',
      lines: balancedLines(cash, sales, '10.00'),
    };

    const noAuth = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(body));
    expect(noAuth.status).toBe(401);

    const viewerPost = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(body, viewerHeaders));
    expect(viewerPost.status).toBe(403);

    const viewerGet = await requestApp(app(), '/api/v1/journal-entries', { headers: viewerHeaders });
    expect(viewerGet.status).toBe(200);

    const dataEntry = await createTestCompany('data_entry');
    const deHeaders = await headersFor('data_entry', dataEntry.userId, dataEntry.companyId);
    const dePost = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(body, deHeaders));
    expect(dePost.status).toBe(403);

    const foreign = await requestApp(app(), `/api/v1/journal-entries/${randomUUID()}`, {
      headers: ownerHeaders,
    });
    expect(foreign.status).toBe(404);

    const badBody = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest({ date: 'not-a-date', lines: [] }, ownerHeaders),
    );
    expect(badBody.status).toBe(400);
  });

  it('lists journal entries with filters and keyset pagination', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    for (let i = 0; i < 5; i += 1) {
      const res = await requestApp(
        app(),
        '/api/v1/journal-entries',
        jsonRequest(
          {
            date: `2026-05-0${i + 1}`,
            memo: `entry ${i}`,
            lines: balancedLines(cash, sales, '1.00'),
          },
          headers,
        ),
      );
      expect(res.status).toBe(201);
    }

    const page1 = await requestApp(app(), '/api/v1/journal-entries?limit=2', { headers });
    const p1 = await page1.json();
    expect(p1.data).toHaveLength(2);
    expect(p1.meta.nextCursor).toBeTruthy();

    const page2 = await requestApp(
      app(),
      `/api/v1/journal-entries?limit=2&cursor=${encodeURIComponent(p1.meta.nextCursor)}`,
      { headers },
    );
    const p2 = await page2.json();
    expect(p2.data).toHaveLength(2);
    const ids = new Set([...p1.data, ...p2.data].map((e: { id: string }) => e.id));
    expect(ids.size).toBe(4);

    const filtered = await requestApp(
      app(),
      '/api/v1/journal-entries?sourceType=manual&from=2026-05-03&to=2026-05-04',
      { headers },
    );
    const f = await filtered.json();
    expect(f.data).toHaveLength(2);
    expect(f.data.every((e: { sourceType: string }) => e.sourceType === 'manual')).toBe(true);
  });

  it('supports draft journal create, edit, post, delete, and blocks deleting posted entries', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');

    const createDraftRes = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-06-01',
          memo: 'Opening draft',
          status: 'draft',
          lines: balancedLines(cash, sales, '250.00'),
        },
        headers,
      ),
    );
    expect(createDraftRes.status).toBe(201);
    const draftBody = await createDraftRes.json();
    const draftId = draftBody.data.id as string;
    expect(draftBody.data.status).toBe('draft');

    // Draft entry should NOT appear in the posted General Ledger for cash
    const glDraftRes = await requestApp(
      app(),
      `/api/v1/ledger/accounts/${cash}`,
      { headers },
    );
    expect(glDraftRes.status).toBe(200);
    const glDraft = await glDraftRes.json();
    expect(glDraft.data.lines).toHaveLength(0);

    // Edit draft lines and memo
    const patchRes = await requestApp(
      app(),
      `/api/v1/journal-entries/${draftId}`,
      jsonRequest(
        {
          date: '2026-06-02',
          memo: 'Edited opening draft',
          lines: balancedLines(cash, sales, '500.00'),
        },
        headers,
        'PATCH',
      ),
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.data.memo).toBe('Edited opening draft');
    expect(patched.data.totalDebit).toBe('500.00');

    // Post the draft journal entry
    const postRes = await requestApp(
      app(),
      `/api/v1/journal-entries/${draftId}/post`,
      { method: 'POST', headers },
    );
    expect(postRes.status).toBe(200);
    const posted = await postRes.json();
    expect(posted.data.status).toBe('posted');

    // Now it appears on GL and cannot be deleted or patched
    const glPostedRes = await requestApp(
      app(),
      `/api/v1/ledger/accounts/${cash}`,
      { headers },
    );
    const glPosted = await glPostedRes.json();
    expect(glPosted.data.lines).toHaveLength(1);
    expect(glPosted.data.lines[0].debit).toBe('500.00');

    const deletePosted = await requestApp(
      app(),
      `/api/v1/journal-entries/${draftId}`,
      { method: 'DELETE', headers },
    );
    expect(deletePosted.status).toBe(409);

    // Create a second draft and delete it
    const draft2Res = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest(
        {
          date: '2026-06-03',
          memo: 'Disposable draft',
          status: 'draft',
          lines: balancedLines(cash, sales, '10.00'),
        },
        headers,
      ),
    );
    expect(draft2Res.status).toBe(201);
    const draft2Id = (await draft2Res.json()).data.id as string;

    const delRes = await requestApp(
      app(),
      `/api/v1/journal-entries/${draft2Id}`,
      { method: 'DELETE', headers },
    );
    expect(delRes.status).toBe(200);

    const afterDel = await requestApp(
      app(),
      `/api/v1/journal-entries/${draft2Id}`,
      { headers },
    );
    expect(afterDel.status).toBe(404);
  });
});

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
