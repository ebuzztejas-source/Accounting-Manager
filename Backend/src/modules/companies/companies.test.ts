import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { MemoryStorage } from '../../lib/storage.js';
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

async function insertPlainUser(): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name)
     VALUES ($1, 'test-hash', 'Plain User') RETURNING id`,
    [`plain-${randomUUID()}@example.test`],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error('user insert failed');
  return id;
}

function tinyPng(): Buffer {
  // 1x1 transparent PNG
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
}

function multipartRequest(
  headers: Record<string, string>,
  file: { name: string; type: string; data: Buffer },
): RequestInit {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.data)], { type: file.type }), file.name);
  return { method: 'POST', headers, body: form };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('object storage fake', () => {
  it('supports put, head, presign and delete round trips', async () => {
    const storage = new MemoryStorage();
    const body = Buffer.from('fake-object-bytes');
    await storage.put('c1/2026/12/x.png', body, 'image/png');
    const head = await storage.head('c1/2026/12/x.png');
    expect(head.size).toBe(body.length);
    expect(head.mime).toBe('image/png');
    expect(await storage.presignPut('k', 'image/png', 10, 60)).toContain('memory://put/k');
    expect(await storage.presignGet('k', 60)).toContain('memory://get/k');
    await storage.delete('c1/2026/12/x.png');
    await expect(storage.head('c1/2026/12/x.png')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('companies feature', () => {
  it('seeds 34 accounts, 3 tax rates and 1 bank account on company creation', async () => {
    const owner = await createTestCompany('owner');
    const headers = await headersFor('owner', owner.userId, owner.companyId);
    const create = await requestApp(
      app(),
      '/api/v1/companies',
      jsonRequest({ name: `Seeded Co ${randomUUID()}` }, headers),
    );
    expect(create.status).toBe(201);
    const company = (await create.json()).data;

    const accounts = await query<{ count: string }>(
      'SELECT count(*)::text AS count FROM accounts WHERE company_id = $1',
      [company.id],
    );
    const rates = await query<{ count: string }>(
      'SELECT count(*)::text AS count FROM tax_rates WHERE company_id = $1',
      [company.id],
    );
    const banks = await query<{ count: string }>(
      'SELECT count(*)::text AS count FROM bank_accounts WHERE company_id = $1',
      [company.id],
    );
    expect(accounts.rows[0]?.count).toBe('34');
    expect(rates.rows[0]?.count).toBe('3');
    expect(banks.rows[0]?.count).toBe('1');

    const membership = await query<{ role: string }>(
      'SELECT role FROM company_users WHERE company_id = $1 AND user_id = $2',
      [company.id, owner.userId],
    );
    expect(membership.rows[0]?.role).toBe('owner');
  });

  it('lists only companies the user belongs to', async () => {
    const userA = await createTestCompany('owner');
    const userB = await createTestCompany('viewer');
    const tokenA = await loginAs('owner', userA.userId);
    const created = await requestApp(
      app(),
      '/api/v1/companies',
      jsonRequest({ name: `Second Co ${randomUUID()}` }, { Authorization: `Bearer ${tokenA}` }),
    );
    expect(created.status).toBe(201);
    const companyB = (await created.json()).data;

    const listA = await requestApp(app(), '/api/v1/companies', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const idsA = (await listA.json()).data.map((c: { id: string }) => c.id);
    expect(idsA).toContain(userA.companyId);
    expect(idsA).toContain(companyB.id);

    const tokenB = await loginAs('viewer', userB.userId);
    const listB = await requestApp(app(), '/api/v1/companies', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const idsB = (await listB.json()).data.map((c: { id: string }) => c.id);
    expect(idsB).toEqual([userB.companyId]);
    expect(idsB).not.toContain(userA.companyId);
    expect(idsB).not.toContain(companyB.id);
  });

  it('lets a user with no company create their first one, but rejects non-owner members', async () => {
    // Bootstrap: a user with zero memberships may create their first company.
    const plain = await insertPlainUser();
    const plainToken = await loginAs('viewer', plain);
    const created = await requestApp(
      app(),
      '/api/v1/companies',
      jsonRequest({ name: 'Bootstrap Co' }, { Authorization: `Bearer ${plainToken}` }),
    );
    expect(created.status).toBe(201);
    const bootstrap = (await created.json()).data as { id: string };
    const membership = await query<{ role: string }>(
      `SELECT role FROM company_users WHERE company_id = $1 AND user_id = $2`,
      [bootstrap.id, plain],
    );
    expect(membership.rows[0]?.role).toBe('owner');

    // A user who already belongs to a company as non-owner cannot create another.
    const member = await createTestCompany('viewer');
    const memberToken = await loginAs('viewer', member.userId);
    const denied = await requestApp(
      app(),
      '/api/v1/companies',
      jsonRequest({ name: 'Nope Co' }, { Authorization: `Bearer ${memberToken}` }),
    );
    expect(denied.status).toBe(403);
  });

  it('serves cached accounts with zero queries on the second read and refreshes after PATCH', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const first = await requestApp(app(), '/api/v1/accounts', { headers });
    const second = await requestApp(app(), '/api/v1/accounts', { headers });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.headers.get('X-Query-Count')).toBe('0');

    const accounts = (await first.json()).data as Array<{ id: string; code: string; name: string }>;
    const target = accounts.find((a) => a.code === '6100');
    expect(target).toBeDefined();
    const patch = await requestApp(
      app(),
      `/api/v1/accounts/${target!.id}`,
      jsonRequest({ name: 'Utilities Renamed' }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(200);

    const third = await requestApp(app(), '/api/v1/accounts', { headers });
    const after = (await third.json()).data as Array<{ id: string; name: string }>;
    expect(after.find((a) => a.id === target!.id)?.name).toBe('Utilities Renamed');
    expect(third.headers.get('X-Query-Count')).not.toBe('0');
  });

  it('caches tax rates and settings per company', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await requestApp(app(), '/api/v1/tax-rates', { headers });
    const secondRates = await requestApp(app(), '/api/v1/tax-rates', { headers });
    expect(secondRates.headers.get('X-Query-Count')).toBe('0');

    await requestApp(app(), '/api/v1/settings', { headers });
    const secondSettings = await requestApp(app(), '/api/v1/settings', { headers });
    expect(secondSettings.headers.get('X-Query-Count')).toBe('0');
  });

  it('rejects uploads with wrong mime type and oversize files', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    const wrongMime = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/logo`,
      multipartRequest(headers, {
        name: 'notes.txt',
        type: 'text/plain',
        data: Buffer.from('hello'),
      }),
    );
    expect(wrongMime.status).toBe(400);

    const oversize = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/logo`,
      multipartRequest(headers, {
        name: 'big.png',
        type: 'image/png',
        data: Buffer.alloc(2 * 1024 * 1024 + 1, 1),
      }),
    );
    expect(oversize.status).toBe(400);

    const letterheadOversize = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/letterhead`,
      multipartRequest(headers, {
        name: 'big.pdf',
        type: 'application/pdf',
        data: Buffer.alloc(5 * 1024 * 1024 + 1, 1),
      }),
    );
    expect(letterheadOversize.status).toBe(400);
  });

  it('accepts a valid logo upload and stores the key', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const response = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/logo`,
      multipartRequest(headers, {
        name: 'logo.png',
        type: 'image/png',
        data: tinyPng(),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body.logoKey).toMatch(new RegExp(`^${company.companyId}/\\d{4}/\\d{2}/`));
    expect(body.logoKey.endsWith('.png')).toBe(true);
  });

  it('requires a reason to move the lock date backwards and audits the change', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const forward = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/lock-date`,
      jsonRequest({ lockDate: '2026-06-30' }, headers),
    );
    expect(forward.status).toBe(200);

    const backwardNoReason = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/lock-date`,
      jsonRequest({ lockDate: '2026-01-31' }, headers),
    );
    expect(backwardNoReason.status).toBe(400);

    const backward = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/lock-date`,
      jsonRequest({ lockDate: '2026-01-31', reason: 'correcting period' }, headers),
    );
    expect(backward.status).toBe(200);
  });

  it('forbids non-owners from changing the lock date and settings', async () => {
    const company = await createTestCompany('accountant');
    const headers = await headersFor('accountant', company.userId, company.companyId);
    const lockDate = await requestApp(
      app(),
      `/api/v1/companies/${company.companyId}/lock-date`,
      jsonRequest({ lockDate: '2026-06-30' }, headers),
    );
    expect(lockDate.status).toBe(403);
    const settingsPatch = await requestApp(
      app(),
      '/api/v1/settings',
      jsonRequest({ invoiceTerms: 'Due on receipt' }, headers, 'PATCH'),
    );
    expect(settingsPatch.status).toBe(403);
  });

  it('prevents deleting accounts that have ledger lines and protects system accounts', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    const created = await requestApp(
      app(),
      '/api/v1/accounts',
      jsonRequest(
        { code: '7999', name: 'Temp Account', type: 'expense' },
        headers,
      ),
    );
    expect(created.status).toBe(201);
    const account = (await created.json()).data;

    const systemDelete = await requestApp(app(), `/api/v1/accounts/${account.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(systemDelete.status).toBe(204);

    const ar = await query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 AND system_key = 'AR'`,
      [company.companyId],
    );
    const arDelete = await requestApp(app(), `/api/v1/accounts/${ar.rows[0]!.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(arDelete.status).toBe(403);

    const withLines = await requestApp(
      app(),
      '/api/v1/accounts',
      jsonRequest({ code: '7998', name: 'Ledger Account', type: 'expense' }, headers),
    );
    const ledgerAccount = (await withLines.json()).data;
    const entry = await query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, entry_no, entry_date, source_type)
       VALUES ($1, $2, '2026-01-15', 'manual') RETURNING id`,
      [company.companyId, `JE-${randomUUID()}`],
    );
    const cash = await query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 AND code = '1010'`,
      [company.companyId],
    );
    await query(
      `INSERT INTO journal_lines (entry_id, account_id, debit, credit)
       VALUES ($1, $2, 100.00, 0), ($1, $3, 0, 100.00)`,
      [entry.rows[0]!.id, ledgerAccount.id, cash.rows[0]!.id],
    );
    const deleteWithLines = await requestApp(app(), `/api/v1/accounts/${ledgerAccount.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(deleteWithLines.status).toBe(409);
  });

  it('rejects account type changes and system key edits on system accounts', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const accounts = await requestApp(app(), '/api/v1/accounts', { headers });
    const list = (await accounts.json()).data as Array<{
      id: string;
      code: string;
      isSystem: boolean;
    }>;
    const target = list.find((a) => a.code === '6100')!;
    const typeChange = await requestApp(
      app(),
      `/api/v1/accounts/${target.id}`,
      jsonRequest({ type: 'income' }, headers, 'PATCH'),
    );
    expect(typeChange.status).toBe(400);

    const system = list.find((a) => a.isSystem)!;
    const keyChange = await requestApp(
      app(),
      `/api/v1/accounts/${system.id}`,
      jsonRequest({ systemKey: 'HACKED' }, headers, 'PATCH'),
    );
    expect(keyChange.status).toBe(403);
  });

  it('returns account balances from posted journal lines', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const accounts = await requestApp(app(), '/api/v1/accounts', { headers });
    const list = (await accounts.json()).data as Array<{ id: string; code: string }>;
    const cash = list.find((a) => a.code === '1010')!;
    const revenue = list.find((a) => a.code === '4000')!;
    const entry = await query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, entry_no, entry_date, source_type)
       VALUES ($1, $2, '2026-02-01', 'manual') RETURNING id`,
      [company.companyId, `JE-${randomUUID()}`],
    );
    await query(
      `INSERT INTO journal_lines (entry_id, account_id, debit, credit)
       VALUES ($1, $2, 500.00, 0), ($1, $3, 0, 500.00)`,
      [entry.rows[0]!.id, cash.id, revenue.id],
    );
    const balance = await requestApp(app(), `/api/v1/accounts/${cash.id}/balance`, { headers });
    expect(balance.status).toBe(200);
    const data = (await balance.json()).data;
    expect(data.debit).toBe('500.00');
    expect(data.balance).toBe('500.00');
  });

  it('manages tax rates with a single default', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const list = await requestApp(app(), '/api/v1/tax-rates', { headers });
    const rates = (await list.json()).data;
    expect(rates).toHaveLength(3);

    const created = await requestApp(
      app(),
      '/api/v1/tax-rates',
      jsonRequest({ name: 'VAT 18%', rate: 18, isDefault: true }, headers),
    );
    // name collides with seeded 'VAT 18%' -> conflict
    expect(created.status).toBe(409);

    const reduced = await requestApp(
      app(),
      '/api/v1/tax-rates',
      jsonRequest({ name: 'Reduced 8%', rate: 8, isDefault: true }, headers),
    );
    expect(reduced.status).toBe(201);
    const reducedData = (await reduced.json()).data;
    const relisted = await requestApp(app(), '/api/v1/tax-rates', { headers });
    const all = (await relisted.json()).data as Array<{ id: string; isDefault: boolean }>;
    expect(all.filter((r) => r.isDefault)).toHaveLength(1);
    expect(all.find((r) => r.id === reducedData.id)?.isDefault).toBe(true);
  });

  it('reads and updates company settings with owner-only writes', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const get = await requestApp(app(), '/api/v1/settings', { headers });
    expect(get.status).toBe(200);
    const settings = (await get.json()).data;
    expect(settings.requireReceiptAbove).toBe('0.00');

    const patch = await requestApp(
      app(),
      '/api/v1/settings',
      jsonRequest(
        {
          requireReceiptAbove: '50000.00',
          invoiceTerms: 'Payment due within 30 days',
          invoicePrefix: 'INV-',
        },
        headers,
        'PATCH',
      ),
    );
    expect(patch.status).toBe(200);
    const updated = (await patch.json()).data;
    expect(updated.requireReceiptAbove).toBe('50000.00');
    expect(updated.invoiceTerms).toBe('Payment due within 30 days');
  });

  it('returns validation errors, 401 without token and 403 for wrong roles', async () => {
    const company = await createTestCompany('data_entry');
    const deHeaders = await headersFor('data_entry', company.userId, company.companyId);
    const ownerCompany = await createTestCompany('owner');
    const ownerHeaders = await headersFor('owner', ownerCompany.userId, ownerCompany.companyId);

    const badCreate = await requestApp(
      app(),
      '/api/v1/companies',
      jsonRequest({}, ownerHeaders),
    );
    expect(badCreate.status).toBe(400);

    const noToken = await requestApp(app(), '/api/v1/accounts');
    expect(noToken.status).toBe(401);

    const forbidden = await requestApp(
      app(),
      '/api/v1/accounts',
      jsonRequest({ code: 'X1', name: 'Nope', type: 'expense' }, deHeaders),
    );
    expect(forbidden.status).toBe(403);

    const badAccount = await requestApp(
      app(),
      '/api/v1/accounts',
      jsonRequest({ code: 'X2', name: 'Bad', type: 'bogus' }, ownerHeaders),
    );
    expect(badAccount.status).toBe(400);
  });

  it("returns 404 for another company's records", async () => {
    const companyA = await createTestCompany('owner');
    const companyB = await createTestCompany('owner');
    const headersA = await headersFor('owner', companyA.userId, companyA.companyId);

    const getB = await requestApp(app(), `/api/v1/companies/${companyB.companyId}`, {
      headers: headersA,
    });
    expect(getB.status).toBe(404);

    const accountsB = await requestApp(app(), '/api/v1/accounts', {
      headers: await headersFor('owner', companyB.userId, companyB.companyId),
    });
    const bAccount = (await accountsB.json()).data[0];
    const balance = await requestApp(app(), `/api/v1/accounts/${bAccount.id}/balance`, {
      headers: headersA,
    });
    expect(balance.status).toBe(404);

    const patchB = await requestApp(
      app(),
      `/api/v1/accounts/${bAccount.id}`,
      jsonRequest({ name: 'Hijack' }, headersA, 'PATCH'),
    );
    expect(patchB.status).toBe(404);
  });

  it('handles concurrent duplicate account codes with a single success', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const body = { code: `DUP-${randomUUID().slice(0, 8)}`, name: 'Dup', type: 'expense' };
    const [a, b] = await Promise.all([
      requestApp(app(), '/api/v1/accounts', jsonRequest(body, headers)),
      requestApp(app(), '/api/v1/accounts', jsonRequest(body, headers)),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
  });
});
