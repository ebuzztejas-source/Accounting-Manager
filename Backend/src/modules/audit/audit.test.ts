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

async function accountIdByCode(companyId: string, code: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE company_id = $1 AND code = $2`,
    [companyId, code],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error(`account ${code} missing`);
  return id;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('backups', () => {
  it('rejects viewer and data_entry on backups and non-owners on backup runs', async () => {
    const owner = await createTestCompany('owner');
    const ownerHeaders = await headersFor('owner', owner.userId, owner.companyId);

    for (const role of ['viewer', 'data_entry'] as const) {
      const member = await createTestCompany(role);
      // attach the member to the owner's company
      await query(
        `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
        [owner.companyId, member.userId, role],
      );
      const headers = await headersFor(role, member.userId, owner.companyId);
      const res = await requestApp(app(), '/api/v1/backups', { headers });
      expect(res.status, `${role} GET /api/v1/backups`).toBe(403);
    }

    // accountant and hr_payroll may view backups
    for (const role of ['accountant', 'hr_payroll'] as const) {
      const member = await createTestCompany(role);
      await query(
        `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
        [owner.companyId, member.userId, role],
      );
      const headers = await headersFor(role, member.userId, owner.companyId);
      const res = await requestApp(app(), '/api/v1/backups', { headers });
      expect(res.status, `${role} GET /api/v1/backups`).toBe(200);
    }

    // trigger_backup is owner-only
    const accountant = await createTestCompany('accountant');
    await query(
      `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
      [owner.companyId, accountant.userId, 'accountant'],
    );
    const accountantHeaders = await headersFor('accountant', accountant.userId, owner.companyId);
    const denied = await requestApp(
      app(),
      '/api/v1/backups/run',
      jsonRequest({}, accountantHeaders),
    );
    expect(denied.status).toBe(403);

    // owner can trigger a manual backup
    const run = await requestApp(app(), '/api/v1/backups/run', jsonRequest({}, ownerHeaders));
    expect(run.status).toBe(201);
    const runBody = await run.json();
    expect(runBody.data.status).toBe('success');
    expect(runBody.data.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Number(runBody.data.sizeBytes)).toBeGreaterThan(0);
    expect(runBody.data.sizeMb).not.toBeNull();
  }, 120_000);

  it('guards the backup report with a token and detects stale backups', async () => {
    const company = await createTestCompany('owner');

    // no token -> 401, wrong token -> 401
    const noToken = await requestApp(app(), '/api/v1/backups/report');
    expect(noToken.status).toBe(401);
    const wrongQuery = await requestApp(app(), '/api/v1/backups/report?token=wrong-token');
    expect(wrongQuery.status).toBe(401);
    const wrongHeader = await requestApp(app(), '/api/v1/backups/report', {
      headers: { 'X-Backup-Token': 'also-wrong' },
    });
    expect(wrongHeader.status).toBe(401);

    // a company with no successful backup is stale
    const fresh = await requestApp(app(), '/api/v1/backups/report?token=test-backup-report-token');
    expect(fresh.status).toBe(200);
    const freshBody = await fresh.json();
    const freshRow = freshBody.data.companies.find(
      (c: { companyId: string }) => c.companyId === company.companyId,
    );
    expect(freshRow.stale).toBe(true);
    expect(freshRow.lastSuccessAt).toBeNull();

    // insert a 30-hour-old successful run -> still stale
    await query(
      `INSERT INTO backup_runs (company_id, kind, status, started_at, finished_at, size_bytes)
       VALUES ($1, 'scheduled', 'success', now() - interval '30 hours',
               now() - interval '30 hours', 1024)`,
      [company.companyId],
    );
    const staleReport = await requestApp(
      app(),
      '/api/v1/backups/report?token=test-backup-report-token',
    );
    const staleBody = await staleReport.json();
    const staleRow = staleBody.data.companies.find(
      (c: { companyId: string }) => c.companyId === company.companyId,
    );
    expect(staleRow.stale).toBe(true);

    // a fresh successful run clears staleness
    const headers = await headersFor('owner', company.userId, company.companyId);
    const run = await requestApp(app(), '/api/v1/backups/run', jsonRequest({}, headers));
    expect(run.status).toBe(201);
    const after = await requestApp(
      app(),
      '/api/v1/backups/report?token=test-backup-report-token',
    );
    const afterBody = await after.json();
    const afterRow = afterBody.data.companies.find(
      (c: { companyId: string }) => c.companyId === company.companyId,
    );
    expect(afterRow.stale).toBe(false);
    expect(afterRow.lastSuccessAt).not.toBeNull();
  }, 120_000);

  it('lists backups for the company only', async () => {
    const company = await createTestCompany('owner');
    const other = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);

    await requestApp(app(), '/api/v1/backups/run', jsonRequest({}, headers));
    await requestApp(app(), '/api/v1/backups/run', jsonRequest({}, otherHeaders));

    const res = await requestApp(app(), '/api/v1/backups', { headers });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].companyId).toBe(company.companyId);
    expect(body.data[0].kind).toBe('manual');
    expect(body.data[0].status).toBe('success');
    expect(body.meta.stale).toBe(false);
  }, 120_000);

  it('returns the stored response on a double-submit with the same Idempotency-Key', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    const body = {
      date: '2026-02-01',
      memo: 'Idempotent JE',
      lines: [
        { account: cash, debit: '25.00' },
        { account: sales, credit: '25.00' },
      ],
    };
    const key = `je-${crypto.randomUUID()}`;
    const init = jsonRequest(body, { ...headers, 'Idempotency-Key': key });
    const first = await requestApp(app(), '/api/v1/journal-entries', init);
    expect(first.status).toBe(201);
    const firstBody = await first.json();
    const second = await requestApp(app(), '/api/v1/journal-entries', init);
    expect(second.status).toBe(201);
    const secondBody = await second.json();
    expect(secondBody.data.entryId).toBe(firstBody.data.entryId);

    // reuse with a different body -> 409
    const conflict = await requestApp(
      app(),
      '/api/v1/journal-entries',
      jsonRequest({ ...body, memo: 'different body' }, { ...headers, 'Idempotency-Key': key }),
    );
    expect(conflict.status).toBe(409);
  });
});
