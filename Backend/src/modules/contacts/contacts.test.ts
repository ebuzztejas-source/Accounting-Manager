import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { logger } from '../../logger.js';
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

async function createContact(
  companyId: string,
  name: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name, tin, phone)
     VALUES ($1, 'client', $2, $3, $4) RETURNING id`,
    [companyId, name, (extra.tin as string) ?? null, (extra.phone as string) ?? null],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error('contact insert failed');
  return id;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('contacts and projects feature', () => {
  it('creates contacts, warns on duplicate TIN and rejects invalid TIN', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    const first = await requestApp(
      app(),
      '/api/v1/contacts',
      jsonRequest({ type: 'client', name: 'Alpha Traders', tin: '123-456' }, headers),
    );
    expect(first.status).toBe(201);
    expect((await first.json()).meta.warnings).toEqual([]);

    const dup = await requestApp(
      app(),
      '/api/v1/contacts',
      jsonRequest({ type: 'supplier', name: 'Beta Supplies', tin: '123-456' }, headers),
    );
    expect(dup.status).toBe(201);
    const dupBody = await dup.json();
    expect(dupBody.meta.warnings.length).toBe(1);
    expect(dupBody.meta.warnings[0]).toContain('123-456');

    const badTin = await requestApp(
      app(),
      '/api/v1/contacts',
      jsonRequest({ type: 'client', name: 'Bad TIN', tin: 'ABC-123' }, headers),
    );
    expect(badTin.status).toBe(400);
  });

  it('returns every contact exactly once across keyset pages and searches partial names', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const names = ['Able Works', 'Baker Ltd', 'Delta Co', 'Echo Inc', 'Foxtrot LLC'];
    for (const name of names) await createContact(company.companyId, name);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url = `/api/v1/contacts?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = await requestApp(app(), url, { headers });
      expect(page.status).toBe(200);
      const body = await page.json();
      for (const c of body.data as Array<{ id: string; name: string }>) {
        expect(seen).not.toContain(c.id);
        seen.push(c.id);
      }
      cursor = body.meta.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(names.length);

    const search = await requestApp(app(), '/api/v1/contacts?q=aker', { headers });
    const hits = (await search.json()).data as Array<{ name: string }>;
    expect(hits.map((h) => h.name)).toEqual(['Baker Ltd']);
  });

  it("includes 'both' contacts in client and supplier pickers", async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await requestApp(
      app(),
      '/api/v1/contacts',
      jsonRequest({ type: 'both', name: 'Dual Purpose' }, headers),
    );
    const clients = await requestApp(app(), '/api/v1/contacts?type=client', { headers });
    const suppliers = await requestApp(app(), '/api/v1/contacts?type=supplier', { headers });
    const clientNames = (await clients.json()).data.map((c: { name: string }) => c.name);
    const supplierNames = (await suppliers.json()).data.map((c: { name: string }) => c.name);
    expect(clientNames).toContain('Dual Purpose');
    expect(supplierNames).toContain('Dual Purpose');
  });

  it('deactivates a contact, hides it from active pickers and keeps history', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId, 'Retired Client');

    const off = await requestApp(
      app(),
      `/api/v1/contacts/${contactId}/deactivate`,
      jsonRequest({}, headers),
    );
    expect(off.status).toBe(200);
    expect((await off.json()).data.isActive).toBe(false);

    const activeOnly = await requestApp(app(), '/api/v1/contacts?active=true', { headers });
    const activeIds = (await activeOnly.json()).data.map((c: { id: string }) => c.id);
    expect(activeIds).not.toContain(contactId);

    const stillThere = await requestApp(app(), `/api/v1/contacts/${contactId}`, { headers });
    expect(stillThere.status).toBe(200);
    expect((await stillThere.json()).data.isActive).toBe(false);
  });

  it('computes contact summary balances and last documents from the ledger views', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId, 'Summary Client');

    await query(
      `INSERT INTO invoices (company_id, number, contact_id, issue_date, due_date, status, total, amount_paid)
       VALUES ($1, $2, $3, '2025-12-01', '2026-01-01', 'posted', 1000.00, 250.00),
              ($1, $4, $3, '2026-06-01', '2027-01-01', 'posted', 400.00, 0)`,
      [company.companyId, `INV-${randomUUID()}`, contactId, `INV-${randomUUID()}`],
    );
    await query(
      `INSERT INTO bills (company_id, number, contact_id, bill_date, due_date, status, total, amount_paid)
       VALUES ($1, $2, $3, '2026-06-01', '2027-01-01', 'posted', 300.00, 0)`,
      [company.companyId, `BILL-${randomUUID()}`, contactId],
    );

    const summary = await requestApp(app(), `/api/v1/contacts/${contactId}/summary`, { headers });
    expect(summary.status).toBe(200);
    const data = (await summary.json()).data;
    expect(data.receivableOutstanding).toBe('1150.00');
    expect(data.payableOutstanding).toBe('300.00');
    expect(data.outstandingBalance).toBe('850.00');
    expect(data.overdueBalance).toBe('750.00');
    expect(data.lastDocuments).toHaveLength(3);
    expect(data.lastDocuments[0].daysOverdue).toBe(0);
  });

  it('creates projects, enforces unique codes and rejects foreign clients', async () => {
    const company = await createTestCompany('owner');
    const other = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const foreignContact = await createContact(other.companyId, 'Foreign Client');

    const created = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-1', name: 'Tower Build', budgetAmount: '2000.00' }, headers),
    );
    expect(created.status).toBe(201);
    const project = (await created.json()).data;

    const dupCode = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-1', name: 'Other' }, headers),
    );
    expect(dupCode.status).toBe(409);

    const badClient = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-2', name: 'Bad Client', clientId: foreignContact }, headers),
    );
    expect(badClient.status).toBe(404);

    const filtered = await requestApp(app(), '/api/v1/projects?status=active&q=Tower', {
      headers,
    });
    const projects = (await filtered.json()).data;
    expect(projects).toHaveLength(1);
    expect(projects[0].id).toBe(project.id);
  });

  it('blocks completion while draft documents exist, then completes', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contactId = await createContact(company.companyId, 'Draft Client');
    const project = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-D', name: 'Draft Project' }, headers),
    );
    const projectId = (await project.json()).data.id;
    await query(
      `INSERT INTO invoices (company_id, number, contact_id, project_id, issue_date, due_date, status, total)
       VALUES ($1, $2, $3, $4, '2026-01-01', '2026-02-01', 'draft', 100.00)`,
      [company.companyId, `INV-${randomUUID()}`, contactId, projectId],
    );

    const blocked = await requestApp(
      app(),
      `/api/v1/projects/${projectId}`,
      jsonRequest({ status: 'completed' }, headers, 'PATCH'),
    );
    expect(blocked.status).toBe(409);
    const drafts = (await blocked.json()).error.details.drafts;
    expect(drafts).toHaveLength(1);
    expect(drafts[0].type).toBe('invoice');

    await query(
      `UPDATE invoices SET status = 'posted' WHERE project_id = $1`,
      [projectId],
    );
    const done = await requestApp(
      app(),
      `/api/v1/projects/${projectId}`,
      jsonRequest({ status: 'completed' }, headers, 'PATCH'),
    );
    expect(done.status).toBe(200);
    expect((await done.json()).data.status).toBe('completed');
  });

  it('computes project summary income, expenses, profit and budget usage', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const project = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-S', name: 'Summary Project', budgetAmount: '2000.00' }, headers),
    );
    const projectId = (await project.json()).data.id;

    const accounts = await query<{ code: string; id: string }>(
      `SELECT code, id FROM accounts WHERE company_id = $1 AND code IN ('4000','5000','1010')`,
      [company.companyId],
    );
    const byCode = Object.fromEntries(accounts.rows.map((a) => [a.code, a.id]));
    const entry = await query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, entry_no, entry_date, source_type)
       VALUES ($1, $2, '2026-03-01', 'manual') RETURNING id`,
      [company.companyId, `JE-${randomUUID()}`],
    );
    await query(
      `INSERT INTO journal_lines (entry_id, account_id, project_id, debit, credit)
       VALUES ($1, $2, $4, 0, 1000.00),
              ($1, $3, $4, 400.00, 0),
              ($1, $5, NULL, 1000.00, 0),
              ($1, $6, NULL, 0, 400.00)`,
      [entry.rows[0]!.id, byCode['4000'], byCode['5000'], projectId, byCode['1010'], byCode['4000']],
    );

    const summary = await requestApp(app(), `/api/v1/projects/${projectId}/summary`, {
      headers,
    });
    expect(summary.status).toBe(200);
    const data = (await summary.json()).data;
    expect(data.income).toBe('1000.00');
    expect(data.expenses).toBe('400.00');
    expect(data.profit).toBe('600.00');
    expect(data.budgetAmount).toBe('2000.00');
    expect(data.budgetUsedPct).toBe('20.00');
  });

  it('manages sites under projects with unique names per project', async () => {
    const company = await createTestCompany('owner');
    const other = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const foreignHeaders = await headersFor('owner', other.userId, other.companyId);
    const project = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-T', name: 'Sites Project' }, headers),
    );
    const projectId = (await project.json()).data.id;
    const foreignProject = await requestApp(
      app(),
      '/api/v1/projects',
      jsonRequest({ code: 'PRJ-F', name: 'Foreign' }, foreignHeaders),
    );
    const foreignProjectId = (await foreignProject.json()).data.id;

    const nested = await requestApp(
      app(),
      `/api/v1/projects/${foreignProjectId}/sites`,
      jsonRequest({ name: 'Should Fail' }, headers),
    );
    expect(nested.status).toBe(404);

    const site = await requestApp(
      app(),
      `/api/v1/projects/${projectId}/sites`,
      jsonRequest({ name: 'Block A', location: 'Dar' }, headers),
    );
    expect(site.status).toBe(201);
    const siteData = (await site.json()).data;

    const dup = await requestApp(
      app(),
      `/api/v1/projects/${projectId}/sites`,
      jsonRequest({ name: 'Block A' }, headers),
    );
    expect(dup.status).toBe(409);

    const list = await requestApp(app(), `/api/v1/projects/${projectId}/sites`, { headers });
    expect((await list.json()).data).toHaveLength(1);

    const patch = await requestApp(
      app(),
      `/api/v1/sites/${siteData.id}`,
      jsonRequest({ location: 'Arusha', isActive: false }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(200);
    const patched = (await patch.json()).data;
    expect(patched.location).toBe('Arusha');
    expect(patched.isActive).toBe(false);
  });

  it('returns 401 without token, 403 for wrong role and 404 for foreign records', async () => {
    const company = await createTestCompany('viewer');
    const other = await createTestCompany('owner');
    const viewerHeaders = await headersFor('viewer', company.userId, company.companyId);
    const ownerHeaders = await headersFor('owner', other.userId, other.companyId);

    const noToken = await requestApp(app(), '/api/v1/contacts');
    expect(noToken.status).toBe(401);

    const forbidden = await requestApp(
      app(),
      '/api/v1/contacts',
      jsonRequest({ type: 'client', name: 'Nope' }, viewerHeaders),
    );
    expect(forbidden.status).toBe(403);

    const foreignContact = await createContact(other.companyId, 'Other Co Contact');
    const foreignGet = await requestApp(app(), `/api/v1/contacts/${foreignContact}`, {
      headers: viewerHeaders,
    });
    expect(foreignGet.status).toBe(404);

    const ownPatch = await requestApp(
      app(),
      `/api/v1/contacts/${foreignContact}`,
      jsonRequest({ name: 'Renamed By Owner' }, ownerHeaders, 'PATCH'),
    );
    expect(ownPatch.status).toBe(200);

    const crossWrite = await requestApp(
      app(),
      `/api/v1/contacts/${foreignContact}`,
      jsonRequest({ name: 'Hijack' }, viewerHeaders, 'PATCH'),
    );
    expect(crossWrite.status).toBe(403);
  });

  it('handles concurrent project creation with duplicate codes', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const code = `RACE-${randomUUID().slice(0, 8)}`;
    const body = { code, name: 'Race Project' };
    const [a, b] = await Promise.all([
      requestApp(app(), '/api/v1/projects', jsonRequest(body, headers)),
      requestApp(app(), '/api/v1/projects', jsonRequest(body, headers)),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('serves a 2,000-contact list in under 150 ms server time', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await query(
      `INSERT INTO contacts (company_id, type, name)
       SELECT $1, 'client', 'Bulk Contact ' || lpad(g::text, 5, '0')
         FROM generate_series(1, 2000) g`,
      [company.companyId],
    );
    // warm the membership cache, then measure server-side durationMs
    await requestApp(app(), '/api/v1/contacts?limit=1', { headers });
    const info = vi.spyOn(logger, 'info');
    const response = await requestApp(app(), '/api/v1/contacts?limit=100', { headers });
    const payload = await response.json();
    const durations = info.mock.calls
      .filter((call) => call[1] === 'request completed')
      .map((call) => (call[0] as { durationMs?: number }).durationMs ?? 0);
    const serverMs = durations.at(-1) ?? 0;
    expect(response.status).toBe(200);
    expect(durations.length).toBeGreaterThan(0);
    console.log(`2000-contact list server time: ${serverMs.toFixed(1)}ms`);
    expect(serverMs).toBeLessThan(150);
    expect(payload.data).toHaveLength(100);
  });
});
