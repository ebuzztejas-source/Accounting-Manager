import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env.js';
import { createApp } from '../../app.js';
import { authHeaders, createTestApp, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { logger } from '../../logger.js';
import { fromDb, lineAmounts, sum, toDb } from '../../money.js';
import { query, type Queryable, type QueryValues } from '../../db.js';
import { createCompanyCache } from '../../cache.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import pg from 'pg';
import { stripOuterTransaction } from '../../../scripts/migrate.js';

class StubQueryable implements Queryable {
  readonly calls: Array<{ text: string; values?: QueryValues }> = [];

  constructor(
    private readonly rows:
      | QueryResultRow[]
      | ((text: string) => QueryResultRow[]) = [{ ready: 1 }],
    private readonly delayMs = 0,
  ) {}

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: QueryValues,
  ): Promise<QueryResult<Row>> {
    void text;
    this.calls.push({ text, values });
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    const rows = typeof this.rows === 'function' ? this.rows(text) : this.rows;
    return {
      rows: rows as Row[],
      rowCount: rows.length,
      command: 'SELECT',
      oid: 0,
      fields: [],
    };
  }
}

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
    return new Response(body, {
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('foundation HTTP behavior', () => {
  it('serves liveness without touching the database', async () => {
    const executor = new StubQueryable();
    const app = createApp({
      executor,
      storageProbe: async () => undefined,
    });
    const response = await requestApp(app, '/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { status: 'ok' }, meta: {} });
  });

  it('checks database and storage readiness and returns a test query-count header', async () => {
    const app = createApp({
      executor: new StubQueryable(),
      storageProbe: async () => undefined,
    });
    const response = await requestApp(app, '/ready');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { status: 'ready' }, meta: {} });
    if (env.nodeEnv === 'test') expect(response.headers.get('x-query-count')).toBe('1');
  });

  it('returns 503 when database or storage readiness fails', async () => {
    const app = createApp({
      executor: new StubQueryable(),
      storageProbe: async () => {
        throw new Error('storage is unavailable');
      },
    });
    const response = await requestApp(app, '/ready');

    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatchObject({
      code: 'INTERNAL',
      requestId: expect.any(String),
      layer: 'infrastructure',
    });
  });

  it('propagates a caller request id and returns it in the response header', async () => {
    const requestId = 'foundation-request-123';
    const response = await requestApp(createApp(), '/health', {
      headers: { 'X-Request-Id': requestId },
    });

    expect(response.headers.get('x-request-id')).toBe(requestId);
  });

  it('returns the standard error response shape with request id and layer', async () => {
    const response = await requestApp(createTestApp(new StubQueryable()), '/api/v1/probe/error');
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Invalid test request.',
      details: { field: 'name' },
      requestId: response.headers.get('x-request-id'),
      layer: 'route/validation',
    });
  });

  it('rejects non-string money fields with a validation error', async () => {
    const response = await requestApp(createTestApp(new StubQueryable()), '/api/v1/probe/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 0.01 }),
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.layer).toBe('route/validation');
  });

  it('accepts JSON money values only when they are strings', async () => {
    const response = await requestApp(createTestApp(new StubQueryable()), '/api/v1/probe/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: '1250000.00' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { accepted: true }, meta: {} });
  });

  it('returns a request id and a 400 validation error for malformed JSON', async () => {
    const response = await requestApp(createTestApp(new StubQueryable()), '/api/v1/probe/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      requestId: response.headers.get('x-request-id'),
      layer: 'route/validation',
    });
  });

  it('maps PostgreSQL constraints to the standard API error codes', async () => {
    const app = createTestApp(new StubQueryable());
    const cases = [
      { pgCode: '23505', status: 409, code: 'CONFLICT' },
      { pgCode: '23503', status: 409, code: 'CONFLICT' },
      { pgCode: '23514', status: 422, code: 'VALIDATION_ERROR' },
      { pgCode: 'P0001', status: 422, code: 'PERIOD_LOCKED' },
    ];

    for (const testCase of cases) {
      const response = await requestApp(app, `/api/v1/probe/pg-error/${testCase.pgCode}`);
      const body = await response.json();
      expect(response.status).toBe(testCase.status);
      expect(body.error.code).toBe(testCase.code);
    }
  });
});

describe('financial decimal helpers', () => {
  it('rounds half up, calculates VAT exactly, and sums rounded lines', () => {
    expect(toDb(fromDb('0.005'))).toBe('0.01');
    const amount = lineAmounts('1', '1250000.00', '18');
    expect(toDb(amount.tax)).toBe('225000.00');
    expect(toDb(amount.total)).toBe('1475000.00');

    const lineOne = lineAmounts('1', '0.03', '18');
    const lineTwo = lineAmounts('1', '0.03', '18');
    expect(toDb(sum([lineOne.total, lineTwo.total]))).toBe('0.08');
  });
});

it('logs a warning with SQL and duration for queries slower than 200 ms', async () => {
  const warning = vi.spyOn(logger, 'warn');
  await query(
    'SELECT $1 AS slow_test_query',
    ['secret-token-value'],
    new StubQueryable([], 210),
  );

  expect(warning).toHaveBeenCalledWith(
    expect.objectContaining({
      sql: 'SELECT $1 AS slow_test_query',
      durationMs: expect.any(Number),
      params: '[REDACTED]',
    }),
    'slow database query',
  );
  expect(JSON.stringify(warning.mock.calls)).not.toContain('secret-token-value');
});

it('keeps company cache entries isolated and invalidates by company version', () => {
  const cache = createCompanyCache<string>({ max: 10, ttl: 1000 });
  cache.set('company-a', 'accounts', 'a-value');
  cache.set('company-b', 'accounts', 'b-value');

  expect(cache.get('company-a', 'accounts')).toBe('a-value');
  expect(cache.get('company-b', 'accounts')).toBe('b-value');
  expect(cache.bumpVersion('company-a')).toBe(1);
  expect(cache.get('company-a', 'accounts')).toBeUndefined();
  expect(cache.getVersion('company-b')).toBe(0);
});

it('encodes keyset cursors opaquely and validates list limits', () => {
  const cursor = { createdAt: '2026-01-02T03:04:05.000Z', id: 'record-1' };
  expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  expect(parseLimit(undefined)).toBe(50);
  expect(parseLimit('100')).toBe(100);
  expect(() => parseLimit('101')).toThrow('Limit must be an integer from 1 to 100.');
  expect(() => decodeCursor('not-a-cursor')).toThrow('The pagination cursor is invalid.');
});

it('keeps PostgreSQL NUMERIC values as strings', () => {
  expect(pg.types.getTypeParser(1700)('1250000.00')).toBe('1250000.00');
});

it('keeps migration contents inside the runner-managed transaction', () => {
  const migration = '-- initial migration\nBEGIN;\nCREATE TABLE sample (id uuid);\nCOMMIT;\n';
  const normalized = stripOuterTransaction(migration);

  expect(normalized).toContain('CREATE TABLE sample');
  expect(normalized).not.toMatch(/^\s*BEGIN\s*;/im);
  expect(normalized).not.toMatch(/^\s*COMMIT\s*;/im);
});

describe.skipIf(!env.testDatabaseUrl)('foundation database authorization', () => {
  it('returns the same stored response for concurrent matching idempotency keys', async () => {
    const company = await createTestCompany('owner');
    const token = await loginAs('owner', company.userId);
    const headers = {
      ...authHeaders(token, company.companyId),
      'Content-Type': 'application/json',
      'Idempotency-Key': `foundation-${randomUUID()}`,
    };
    const app = createTestApp();
    const [first, second] = await Promise.all([
      requestApp(app, '/api/v1/probe/idempotency', {
        method: 'POST',
        headers,
        body: JSON.stringify({ amount: '1250000.00' }),
      }),
      requestApp(app, '/api/v1/probe/idempotency', {
        method: 'POST',
        headers,
        body: JSON.stringify({ amount: '1250000.00' }),
      }),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(firstBody).toEqual(secondBody);

    const mismatch = await requestApp(app, '/api/v1/probe/idempotency', {
      method: 'POST',
      headers,
      body: JSON.stringify({ amount: '12.00' }),
    });
    expect(mismatch.status).toBe(409);
  });
});

describe('authorization and tenant isolation', () => {
  const userId = 'c415447b-1024-42d0-8c88-51004ee6241b';
  const companyId = 'd747e9a1-f195-4f3f-bb59-ae2c6e8e2d03';

  it('returns 401 when the request has no token', async () => {
    const response = await requestApp(createTestApp(new StubQueryable()), '/api/v1/probe/owner', {
      headers: { 'X-Company-Id': companyId },
    });

    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 403 when a viewer requests an owner-only action', async () => {
    const executor = new StubQueryable(() => [{ companyId, role: 'viewer' }]);
    const token = await loginAs('viewer', userId);
    const response = await requestApp(
      createTestApp(executor),
      '/api/v1/probe/owner',
      { headers: authHeaders(token, companyId) },
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
  });

  it("hides another company's contact with a company-scoped 404", async () => {
    const foreignContactId = 'd615bfe8-0bcc-41bc-8ab2-512831e8cf8e';
    const executor = new StubQueryable((text) =>
      text.includes('FROM company_users') ? [{ companyId, role: 'owner' }] : [],
    );
    const token = await loginAs('owner', userId);
    const response = await requestApp(
      createTestApp(executor),
      `/api/v1/probe/contacts/${foreignContactId}`,
      { headers: authHeaders(token, companyId) },
    );
    const contactQuery = executor.calls.find((call) => call.text.includes('FROM contacts'));

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
    expect(contactQuery?.text).toContain('id = $1 AND company_id = $2');
    expect(contactQuery?.values).toEqual([foreignContactId, companyId]);
  });
});
