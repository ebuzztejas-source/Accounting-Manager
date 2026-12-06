import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application, Router } from 'express';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs, type TestCompany } from '../../../tests/helpers/index.js';
import { userRateLimit } from '../../auth.js';
import { query } from '../../db.js';
import type { CompanyRole } from '../auth/auth.types.js';

// One shared app instance so rate-limit state persists across requests.
const sharedApp: Application = createApp();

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

async function headersFor(
  role: CompanyRole,
  userId: string,
  companyId: string,
): Promise<Record<string, string>> {
  const token = await loginAs(role, userId);
  return authHeaders(token, companyId);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('hardening feature', () => {
  let companyA: TestCompany;
  let companyB: TestCompany;
  let headersA: Record<string, string>;
  let headersB: Record<string, string>;

  async function setup(): Promise<void> {
    if (companyA) return;
    companyA = await createTestCompany('owner');
    companyB = await createTestCompany('owner');
    headersA = await headersFor('owner', companyA.userId, companyA.companyId);
    headersB = await headersFor('owner', companyB.userId, companyB.companyId);
  }

  it('sets security headers and no x-powered-by', async () => {
    const res = await requestApp(sharedApp, '/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves CORS headers for allowed origins (permissive outside production)', async () => {
    const res = await requestApp(sharedApp, '/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeTruthy();
  });

  it('serves OpenAPI JSON and Swagger UI docs', async () => {
    const spec = await requestApp(sharedApp, '/openapi.json');
    expect(spec.status).toBe(200);
    const doc = (await spec.json()) as { openapi?: string; paths?: Record<string, unknown> };
    expect(doc.openapi).toBe('3.0.3');
    expect(Object.keys(doc.paths ?? {})).toContain('/api/v1/search');
    expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(50);

    const docs = await requestApp(sharedApp, '/docs/');
    expect(docs.status).toBe(200);
    expect(docs.headers.get('content-type')).toContain('text/html');
  });

  it('returns 400 when X-Company-Id is missing', async () => {
    await setup();
    const token = await loginAs('owner', companyA.userId);
    const res = await requestApp(sharedApp, '/api/v1/invoices', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 for malformed JSON and 413 for oversized bodies', async () => {
    await setup();
    const bad = await requestApp(sharedApp, '/api/v1/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headersA },
      body: '{not json',
    });
    expect(bad.status).toBe(400);

    const big = await requestApp(sharedApp, '/api/v1/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headersA },
      body: JSON.stringify({ name: 'x'.repeat(1_100_000) }),
    });
    expect(big.status).toBe(413);
  });

  it('is not vulnerable to SQL injection in string filters', async () => {
    await setup();
    const payloads = [
      "%' OR '1'='1",
      "'; DROP TABLE contacts; --",
      "1' UNION SELECT * FROM users--",
    ];
    for (const q of payloads) {
      const encoded = encodeURIComponent(q);
      for (const path of [
        `/api/v1/contacts?q=${encoded}`,
        `/api/v1/invoices?q=${encoded}`,
        `/api/v1/search?q=${encoded}&limit=5`,
      ]) {
        const res = await requestApp(sharedApp, path, { headers: headersA });
        expect(res.status, `${path} -> ${res.status}`).toBe(200);
      }
    }
    // contacts table still exists and is intact
    const check = await query('SELECT count(*)::int AS n FROM contacts');
    expect(check.rows[0]!.n).toBeGreaterThanOrEqual(0);
  });

  it('returns 404 for another company\'s records by id', async () => {
    await setup();
    const contact = await query<{ id: string }>(
      `INSERT INTO contacts (company_id, type, name) VALUES ($1, 'client', $2) RETURNING id`,
      [companyA.companyId, `TenantA ${randomUUID()}`],
    );
    const contactId = contact.rows[0]!.id;
    const contactRes = await requestApp(sharedApp, `/api/v1/contacts/${contactId}`, {
      headers: headersB,
    });
    expect([403, 404]).toContain(contactRes.status);
    expect(contactRes.status).not.toBe(200);

    const account = await query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 LIMIT 1`,
      [companyA.companyId],
    );
    if (account.rows[0]) {
      const ledgerRes = await requestApp(
        sharedApp,
        `/api/v1/ledger/accounts/${account.rows[0].id}`,
        { headers: headersB },
      );
      expect([403, 404]).toContain(ledgerRes.status);
    }
  });

  it('handles concurrent identical requests', async () => {
    await setup();
    const [a, b] = await Promise.all([
      requestApp(sharedApp, '/api/v1/contacts', { headers: headersA }),
      requestApp(sharedApp, '/api/v1/contacts', { headers: headersA }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it('rate-limits per user with 429 and Retry-After', async () => {
    // Probe router exercising userRateLimit(2) directly.
    const probe = express.Router() as Router;
    probe.get(
      '/limited',
      (req, _res, next) => {
        req.auth = { userId: randomUUID() };
        next();
      },
      userRateLimit(2),
      (_req, res) => res.json({ ok: true }),
    );
    const app = createApp({ apiRouter: probe });
    const statuses: number[] = [];
    let retryAfter: string | null = null;
    for (let i = 0; i < 3; i++) {
      const res = await requestApp(app, '/api/v1/limited');
      statuses.push(res.status);
      if (res.status === 429) retryAfter = res.headers.get('retry-after');
    }
    expect(statuses.slice(0, 2)).toEqual([200, 200]);
    expect(statuses[2]).toBe(429);
    expect(retryAfter).toBeTruthy();
  });

  it('rate-limits login attempts per IP (10/min) — run last', async () => {
    await setup();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await requestApp(sharedApp, '/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong-password-1' }),
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401 || s === 400 || s === 422)).toBe(true);
    expect(statuses[10]).toBe(429);
  }, 60_000);
});
