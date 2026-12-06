import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { getStorage } from '../../lib/storage.js';
import { hashPassword } from '../auth/password.js';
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

async function createContactViaApi(
  headers: Record<string, string>,
  type: 'client' | 'supplier' = 'client',
  name = `Audit Contact ${randomUUID().slice(0, 8)}`,
): Promise<{ id: string; name: string }> {
  const res = await requestApp(
    app(),
    '/api/v1/contacts',
    jsonRequest({ type, name }, headers),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data;
}

async function auditWatermark(companyId: string): Promise<string> {
  const result = await query<{ id: string }>(
    `SELECT COALESCE(max(id), 0)::text AS id FROM audit_logs WHERE company_id = $1`,
    [companyId],
  );
  return result.rows[0]?.id ?? '0';
}

interface AuditRow {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
}

async function auditRowsSince(companyId: string, watermark: string): Promise<AuditRow[]> {
  const result = await query<AuditRow>(
    `SELECT id::text AS id, user_id AS "userId", action,
            entity_type AS "entityType", entity_id AS "entityId",
            old_values AS "oldValues", new_values AS "newValues"
       FROM audit_logs
      WHERE company_id = $1 AND id > $2::bigint
      ORDER BY id`,
    [companyId, watermark],
  );
  return result.rows;
}

async function expectAuditedWrite(
  companyId: string,
  actorUserId: string,
  write: () => Promise<void>,
): Promise<AuditRow[]> {
  const watermark = await auditWatermark(companyId);
  await write();
  const rows = await auditRowsSince(companyId, watermark);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.userId, `audit row ${row.id} (${row.action} ${row.entityType})`).toBe(actorUserId);
  }
  return rows;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('audit feature', () => {
  it('writes audit rows with correct old/new JSON for create, update and void', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    // create -> insert row, new_values populated, old_values null
    const contact = await createContactViaApi(headers, 'client', 'JSON Audit Client');
    const created = await query<AuditRow>(
      `SELECT id::text AS id, user_id AS "userId", action,
              entity_type AS "entityType", entity_id AS "entityId",
              old_values AS "oldValues", new_values AS "newValues"
         FROM audit_logs
        WHERE company_id = $1 AND entity_type = 'contacts' AND entity_id = $2
          AND action = 'insert'`,
      [company.companyId, contact.id],
    );
    expect(created.rows).toHaveLength(1);
    expect(created.rows[0]!.oldValues).toBeNull();
    expect(created.rows[0]!.newValues?.name).toBe('JSON Audit Client');
    expect(created.rows[0]!.userId).toBe(company.userId);

    // update -> update row with old and new JSON
    const patch = await requestApp(
      app(),
      `/api/v1/contacts/${contact.id}`,
      jsonRequest({ name: 'JSON Audit Client Renamed' }, headers, 'PATCH'),
    );
    expect(patch.status).toBe(200);
    const updated = await query<AuditRow>(
      `SELECT id::text AS id, action, old_values AS "oldValues",
              new_values AS "newValues"
         FROM audit_logs
        WHERE company_id = $1 AND entity_type = 'contacts' AND entity_id = $2
          AND action = 'update'
        ORDER BY id DESC LIMIT 1`,
      [company.companyId, contact.id],
    );
    expect(updated.rows).toHaveLength(1);
    expect(updated.rows[0]!.oldValues?.name).toBe('JSON Audit Client');
    expect(updated.rows[0]!.newValues?.name).toBe('JSON Audit Client Renamed');

    // void -> update row capturing status transition to void
    const supplier = await createContactViaApi(headers, 'supplier', 'Void Supplier');
    const invoiceRes = await requestApp(
      app(),
      '/api/v1/invoices',
      jsonRequest(
        {
          contactId: supplier.id,
          issueDate: '2026-03-01',
          dueDate: '2026-03-31',
          items: [{ description: 'Voidable', quantity: 1, unitPrice: '100.00', taxRate: 0 }],
        },
        headers,
      ),
    );
    expect(invoiceRes.status).toBe(201);
    const invoice = (await invoiceRes.json()).data;
    const post = await requestApp(app(), `/api/v1/invoices/${invoice.id}/post`, jsonRequest({}, headers));
    expect(post.status).toBe(200);
    const voidRes = await requestApp(
      app(),
      `/api/v1/invoices/${invoice.id}/void`,
      jsonRequest({ reason: 'audit test void' }, headers),
    );
    expect(voidRes.status).toBe(200);
    const voided = await query<AuditRow>(
      `SELECT id::text AS id, action, old_values AS "oldValues",
              new_values AS "newValues"
         FROM audit_logs
        WHERE company_id = $1 AND entity_type = 'invoices' AND entity_id = $2
          AND new_values ->> 'status' = 'void'
        ORDER BY id DESC LIMIT 1`,
      [company.companyId, invoice.id],
    );
    expect(voided.rows).toHaveLength(1);
    expect(voided.rows[0]!.action).toBe('update');
    expect(voided.rows[0]!.oldValues?.status).toBe('posted');
    expect(voided.rows[0]!.newValues?.status).toBe('void');
  });

  it('returns entity history with field-level differences', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contact = await createContactViaApi(headers, 'client', 'History Client');
    await requestApp(
      app(),
      `/api/v1/contacts/${contact.id}`,
      jsonRequest({ phone: '+255700000001' }, headers, 'PATCH'),
    );

    const res = await requestApp(
      app(),
      `/api/v1/audit/history/contacts/${contact.id}`,
      { headers },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.entityType).toBe('contacts');
    expect(body.data.entityId).toBe(contact.id);
    expect(body.data.entries.length).toBeGreaterThanOrEqual(2);
    const actions = body.data.entries.map((e: { action: string }) => e.action);
    expect(actions).toContain('insert');
    expect(actions).toContain('update');
    const update = body.data.entries.find(
      (e: { action: string }) => e.action === 'update',
    );
    const phoneChange = update.changes.find(
      (c: { field: string }) => c.field === 'phone',
    );
    expect(phoneChange).toMatchObject({ before: null, after: '+255700000001' });
  });

  it('filters the activity feed by entityType, action, user, entityId and date', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const contact = await createContactViaApi(headers, 'client', 'Filter Client');
    await requestApp(
      app(),
      `/api/v1/contacts/${contact.id}`,
      jsonRequest({ name: 'Filter Client v2' }, headers, 'PATCH'),
    );

    const byEntity = await requestApp(
      app(),
      `/api/v1/audit?entityType=contacts&entityId=${contact.id}`,
      { headers },
    );
    expect(byEntity.status).toBe(200);
    const entityRows = (await byEntity.json()).data;
    expect(entityRows.length).toBe(2);
    expect(entityRows.every((r: { entityType: string }) => r.entityType === 'contacts')).toBe(true);

    const byAction = await requestApp(app(), '/api/v1/audit?action=insert&entityType=contacts', {
      headers,
    });
    const insertRows = (await byAction.json()).data;
    expect(insertRows.length).toBeGreaterThanOrEqual(1);
    expect(insertRows.every((r: { action: string }) => r.action === 'insert')).toBe(true);

    const byUser = await requestApp(app(), '/api/v1/audit?user=Foundation', { headers });
    const userRows = (await byUser.json()).data;
    expect(userRows.length).toBeGreaterThanOrEqual(1);

    const today = new Date().toISOString().slice(0, 10);
    const byDate = await requestApp(app(), `/api/v1/audit?from=${today}&to=${today}`, {
      headers,
    });
    const dateRows = (await byDate.json()).data;
    expect(dateRows.length).toBeGreaterThanOrEqual(2);

    const byUserId = await requestApp(app(), `/api/v1/audit?userId=${company.userId}`, {
      headers,
    });
    const userIdRows = (await byUserId.json()).data;
    expect(userIdRows.every((r: { userId: string }) => r.userId === company.userId)).toBe(true);
  });

  it('rejects viewer and data_entry on audit endpoints and non-owners on backup runs', async () => {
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
      for (const path of ['/api/v1/audit', '/api/v1/backups']) {
        const res = await requestApp(app(), path, { headers });
        expect(res.status, `${role} GET ${path}`).toBe(403);
      }
      const history = await requestApp(
        app(),
        `/api/v1/audit/history/contacts/${randomUUID()}`,
        { headers },
      );
      expect(history.status).toBe(403);
    }

    // accountant and hr_payroll may view the audit feed
    for (const role of ['accountant', 'hr_payroll'] as const) {
      const member = await createTestCompany(role);
      await query(
        `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
        [owner.companyId, member.userId, role],
      );
      const headers = await headersFor(role, member.userId, owner.companyId);
      const res = await requestApp(app(), '/api/v1/audit', { headers });
      expect(res.status, `${role} GET /api/v1/audit`).toBe(200);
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

  it('sets user_id on audit rows for a write through every module', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const actor = company.userId;

    const steps: Array<[string, () => Promise<void>]> = [];

    steps.push(['accounts', async () => {
      const res = await requestApp(app(), '/api/v1/accounts', jsonRequest(
        { code: `9${String(Math.floor(Math.random() * 900) + 100)}`, name: 'Audit Module Account', type: 'expense' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    let employeeId = '';
    steps.push(['employees', async () => {
      const res = await requestApp(app(), '/api/v1/employees', jsonRequest(
        { fullName: 'Audit Module Employee', basicSalary: '500000.00' },
        headers,
      ));
      expect(res.status).toBe(201);
      employeeId = (await res.json()).data.id;
    }]);

    steps.push(['advances', async () => {
      const res = await requestApp(app(), '/api/v1/salary-advances', jsonRequest(
        { employeeId, amount: '10000.00', monthlyRecovery: '5000.00', date: '2026-01-05' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['attachments', async () => {
      const presign = await requestApp(app(), '/api/v1/attachments/presign', jsonRequest(
        {
          entityType: 'company',
          entityId: company.companyId,
          fileName: 'audit-proof.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 11,
        },
        headers,
      ));
      expect(presign.status).toBe(201);
      const { storageKey } = (await presign.json()).data;
      await getStorage().put(storageKey, Buffer.from('hello audit'), 'application/pdf');
      const confirm = await requestApp(app(), '/api/v1/attachments/confirm', jsonRequest(
        { storageKey },
        headers,
      ));
      expect(confirm.status).toBe(201);
    }]);

    steps.push(['banking', async () => {
      const res = await requestApp(app(), '/api/v1/bank-accounts', jsonRequest(
        { bankName: 'Audit Bank', accountName: 'Audit Ops', accountNumber: '556677' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    let supplierId = '';
    steps.push(['bills', async () => {
      const supplier = await createContactViaApi(headers, 'supplier', 'Module Supplier');
      supplierId = supplier.id;
      const res = await requestApp(app(), '/api/v1/bills', jsonRequest(
        {
          contactId: supplierId,
          billDate: '2026-03-01',
          dueDate: '2026-03-31',
          items: [{ description: 'Module bill line', quantity: 1, unitPrice: '250.00', taxRate: 0 }],
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['companies', async () => {
      const res = await requestApp(
        app(),
        `/api/v1/companies/${company.companyId}`,
        jsonRequest({ name: 'Audit Renamed Company' }, headers, 'PATCH'),
      );
      expect(res.status).toBe(200);
    }]);

    steps.push(['contacts', async () => {
      const res = await requestApp(app(), '/api/v1/contacts', jsonRequest(
        { type: 'client', name: 'Module Write Contact' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['expenses', async () => {
      const res = await requestApp(app(), '/api/v1/expenses', jsonRequest(
        {
          date: '2026-03-05',
          payeeName: 'Module Expense Payee',
          amount: '1000.00',
          expenseAccountId: await accountIdByCode(company.companyId, '5000'),
          paidFromAccountId: await accountIdByCode(company.companyId, '1010'),
          method: 'cash',
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['exports', async () => {
      const res = await requestApp(app(), '/api/v1/exports', jsonRequest(
        { type: 'audit-log', format: 'xlsx', params: {} },
        headers,
      ));
      expect([200, 201, 202]).toContain(res.status);
    }]);

    let clientId = '';
    steps.push(['invoices', async () => {
      const client = await createContactViaApi(headers, 'client', 'Module Client');
      clientId = client.id;
      const res = await requestApp(app(), '/api/v1/invoices', jsonRequest(
        {
          contactId: clientId,
          issueDate: '2026-03-01',
          dueDate: '2026-03-31',
          items: [{ description: 'Module invoice line', quantity: 1, unitPrice: '400.00', taxRate: 0 }],
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['ledger', async () => {
      const cash = await accountIdByCode(company.companyId, '1010');
      const sales = await accountIdByCode(company.companyId, '4000');
      const res = await requestApp(app(), '/api/v1/journal-entries', jsonRequest(
        {
          date: '2026-01-15',
          memo: 'Module audit JE',
          lines: [
            { account: cash, debit: '10.00' },
            { account: sales, credit: '10.00' },
          ],
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['payments', async () => {
      const invoiceRes = await requestApp(app(), '/api/v1/invoices', jsonRequest(
        {
          contactId: clientId,
          issueDate: '2026-03-02',
          dueDate: '2026-04-01',
          items: [{ description: 'Payable invoice', quantity: 1, unitPrice: '300.00', taxRate: 0 }],
        },
        headers,
      ));
      expect(invoiceRes.status).toBe(201);
      const invoice = (await invoiceRes.json()).data;
      const post = await requestApp(
        app(),
        `/api/v1/invoices/${invoice.id}/post`,
        jsonRequest({}, headers),
      );
      expect(post.status).toBe(200);
      const posted = (await post.json()).data;
      const res = await requestApp(app(), '/api/v1/payments', jsonRequest(
        {
          direction: 'received',
          contactId: clientId,
          accountId: await accountIdByCode(company.companyId, '1010'),
          date: '2026-03-10',
          amount: posted.total,
          method: 'cash',
          allocations: [{ invoiceId: invoice.id, amount: posted.total }],
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['payroll', async () => {
      const res = await requestApp(app(), '/api/v1/payroll/runs', jsonRequest(
        { year: 2026, month: 7, payDate: '2026-07-31' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['projects', async () => {
      const res = await requestApp(app(), '/api/v1/projects', jsonRequest(
        { code: 'PRJ-AUDIT', name: 'Audit Module Project' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['quotations', async () => {
      const res = await requestApp(app(), '/api/v1/quotations', jsonRequest(
        {
          contactId: clientId,
          issueDate: '2026-03-01',
          validUntil: '2026-03-31',
          items: [{ description: 'Module quote', quantity: 1, unitPrice: '100.00', taxRate: 0 }],
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['reconciliation', async () => {
      const bankAccounts = await query<{ id: string }>(
        `SELECT id FROM bank_accounts WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [company.companyId],
      );
      const bankAccountId = bankAccounts.rows[0]?.id;
      expect(bankAccountId).toBeTruthy();
      const res = await requestApp(app(), '/api/v1/bank/reconciliations', jsonRequest(
        { bankAccountId, asOfDate: '2026-01-31', statementBalance: '0.00' },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['taxrates', async () => {
      const res = await requestApp(app(), '/api/v1/tax-rates', jsonRequest(
        { name: `Audit Rate ${randomUUID().slice(0, 6)}`, rate: 5 },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['users', async () => {
      const res = await requestApp(app(), '/api/v1/users', jsonRequest(
        {
          email: `audit-user-${randomUUID().slice(0, 8)}@example.test`,
          fullName: 'Audit Module User',
          role: 'viewer',
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    steps.push(['vouchers', async () => {
      const res = await requestApp(app(), '/api/v1/cash-vouchers', jsonRequest(
        {
          date: '2026-03-06',
          payeeName: 'Module Voucher Payee',
          purpose: 'Module voucher purpose',
          amount: '50.00',
        },
        headers,
      ));
      expect(res.status).toBe(201);
    }]);

    for (const [moduleName, write] of steps) {
      await expectAuditedWrite(company.companyId, actor, write).catch((error) => {
        throw new Error(`module ${moduleName}: ${error instanceof Error ? error.message : error}`);
      });
    }

    // auth module: a successful login writes an audit row with user_id set
    const email = `audit-login-${randomUUID().slice(0, 8)}@example.test`;
    const password = 'correct-horse-battery';
    const userId = randomUUID();
    await query(
      `INSERT INTO users (id, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)`,
      [userId, email, await hashPassword(password), 'Audit Login User'],
    );
    const login = await requestApp(
      app(),
      '/api/v1/auth/login',
      jsonRequest({ email, password }),
    );
    expect(login.status).toBe(200);
    const loginAudit = await query<{ userId: string | null; action: string }>(
      `SELECT user_id AS "userId", action FROM audit_logs
        WHERE user_id = $1 AND action = 'login'
        ORDER BY id DESC LIMIT 1`,
      [userId],
    );
    expect(loginAudit.rows[0]?.userId).toBe(userId);

    void supplierId;
  }, 180_000);

  it('rejects audit rows updates and deletes (append-only)', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    await createContactViaApi(headers, 'client', 'Immutable Contact');
    const row = await query<{ id: string }>(
      `SELECT id::text AS id FROM audit_logs WHERE company_id = $1 LIMIT 1`,
      [company.companyId],
    );
    const id = row.rows[0]?.id;
    expect(id).toBeTruthy();
    await expect(
      query(`UPDATE audit_logs SET action = 'tampered' WHERE id = $1`, [id]),
    ).rejects.toThrow(/append-only/);
    await expect(query(`DELETE FROM audit_logs WHERE id = $1`, [id])).rejects.toThrow(
      /append-only/,
    );
  });

  it('returns 400 on invalid filters, 401 without a token and 404 cross-tenant', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);

    // no token -> 401
    const noToken = await requestApp(app(), '/api/v1/audit');
    expect(noToken.status).toBe(401);
    const noTokenBackups = await requestApp(app(), '/api/v1/backups');
    expect(noTokenBackups.status).toBe(401);

    // validation errors -> 400
    for (const path of [
      '/api/v1/audit?entityType=bogus',
      '/api/v1/audit?limit=0',
      '/api/v1/audit?limit=101',
      '/api/v1/audit?from=not-a-date',
      '/api/v1/audit?entityId=not-a-uuid',
      '/api/v1/audit/history/invoices/not-a-uuid',
      '/api/v1/audit?cursor=!!!invalid!!!',
    ]) {
      const res = await requestApp(app(), path, { headers });
      expect(res.status, path).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }

    // POST /backups/run validation
    const badNotes = await requestApp(
      app(),
      '/api/v1/backups/run',
      jsonRequest({ notes: 42 }, headers),
    );
    expect(badNotes.status).toBe(400);

    // another company's record -> 404 on entity history
    const other = await createTestCompany('owner');
    const otherHeaders = await headersFor('owner', other.userId, other.companyId);
    const foreignContact = await createContactViaApi(otherHeaders, 'client', 'Foreign Contact');
    const foreign = await requestApp(
      app(),
      `/api/v1/audit/history/contacts/${foreignContact.id}`,
      { headers },
    );
    expect(foreign.status).toBe(404);

    // unknown entity id in own company -> 404
    const missing = await requestApp(
      app(),
      `/api/v1/audit/history/invoices/${randomUUID()}`,
      { headers },
    );
    expect(missing.status).toBe(404);
  });

  it('returns the stored response on a double-submit with the same Idempotency-Key', async () => {
    const company = await createTestCompany('owner');
    const headers = await headersFor('owner', company.userId, company.companyId);
    const cash = await accountIdByCode(company.companyId, '1010');
    const sales = await accountIdByCode(company.companyId, '4000');
    const body = {
      date: '2026-02-01',
      memo: 'Idempotent audit JE',
      lines: [
        { account: cash, debit: '25.00' },
        { account: sales, credit: '25.00' },
      ],
    };
    const key = `audit-${randomUUID()}`;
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
