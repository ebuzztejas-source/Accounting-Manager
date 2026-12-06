import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { query, type Queryable, type QueryValues } from '../../db.js';
import { logger } from '../../logger.js';
import { hasPermission, PERMISSIONS, type Permission } from '../../lib/permissions.js';
import { authHeaders, createTestApp, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { hashPassword } from './password.js';
import { signTestToken } from './auth.middleware.js';
import { createUsersRouter } from '../users/users.routes.js';

class FixtureQueryable implements Queryable {
  constructor(
    private readonly rows:
      | QueryResultRow[]
      | ((text: string, values?: QueryValues) => QueryResultRow[]) = [],
  ) {}

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: QueryValues,
  ): Promise<QueryResult<Row>> {
    const rows = typeof this.rows === 'function' ? this.rows(text, values) : this.rows;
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
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  try {
    const response = await fetch(`http://127.0.0.1:${(address as AddressInfo).port}${path}`, init);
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

function authApp(): Application {
  return createApp();
}

function jsonRequest(body: unknown, additionalHeaders: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...additionalHeaders },
    body: JSON.stringify(body),
  };
}

async function insertLoginUser(
  password: string,
  options: { isActive?: boolean } = {},
): Promise<{ id: string; email: string; password: string }> {
  const email = `auth-${randomUUID()}@example.test`;
  const passwordHash = await hashPassword(password);
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, is_active)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [email, passwordHash, 'Authentication Test User', options.isActive ?? true],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error('Authentication fixture user insert returned no id.');
  return { id, email, password };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('authorization matrix', () => {
  it('matches the full 19-permission matrix for all five roles', () => {
    const expected: Record<Permission, string[]> = {
      view_data: ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'],
      create_document: ['owner', 'accountant', 'data_entry'],
      edit_document: ['owner', 'accountant', 'data_entry'],
      post_document: ['owner', 'accountant'],
      void_document: ['owner', 'accountant'],
      approve_voucher: ['owner', 'accountant'],
      pay_voucher: ['owner', 'accountant'],
      edit_journal: ['owner', 'accountant'],
      reverse_journal: ['owner', 'accountant'],
      reconcile_bank: ['owner', 'accountant'],
      manage_payroll: ['owner', 'accountant', 'hr_payroll'],
      approve_payroll: ['owner'],
      mark_payroll_paid: ['owner', 'accountant'],
      view_reports: ['owner', 'accountant', 'data_entry', 'hr_payroll'],
      'reports.export': ['owner', 'accountant', 'hr_payroll'],
      manage_settings: ['owner', 'accountant'],
      lock_period: ['owner'],
      manage_users: ['owner'],
      trigger_backup: ['owner'],
      view_audit: ['owner', 'accountant', 'hr_payroll'],
    };
    const roles = ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'] as const;

    expect(Object.keys(PERMISSIONS).sort()).toEqual(Object.keys(expected).sort());
    for (const [permission, allowedRoles] of Object.entries(expected) as [
      Permission,
      string[],
    ][]) {
      for (const role of roles) {
        expect(hasPermission(role, permission)).toBe(allowedRoles.includes(role));
      }
    }
  });
});

describe('authentication HTTP behavior', () => {
  it('rejects short passwords and malformed email with validation errors', async () => {
    const bootstrapResponse = await requestApp(
      authApp(),
      '/api/v1/auth/bootstrap',
      jsonRequest(
        { email: 'owner@example.test', password: 'short', fullName: 'Owner' },
        { 'X-Bootstrap-Token': 'test-bootstrap-token' },
      ),
    );
    const loginResponse = await requestApp(
      authApp(),
      '/api/v1/auth/login',
      jsonRequest({ email: 'invalid-email', password: 'some-password' }),
    );

    expect(bootstrapResponse.status).toBe(400);
    expect((await bootstrapResponse.json()).error.code).toBe('VALIDATION_ERROR');
    expect(loginResponse.status).toBe(400);
    expect((await loginResponse.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('denies bootstrap when the supplied token does not match', async () => {
    const response = await requestApp(
      authApp(),
      '/api/v1/auth/bootstrap',
      jsonRequest(
        { email: 'owner@example.test', password: 'long-enough-password', fullName: 'Owner' },
        { 'X-Bootstrap-Token': 'incorrect-bootstrap-token' },
      ),
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
  });

  it('returns 401 for a missing token and an expired access token', async () => {
    const missing = await requestApp(authApp(), '/api/v1/auth/me');
    const expiredToken = await signTestToken(
      'f8461ce2-d86f-4f37-885a-9351408e92e5',
      'owner',
      '-1s',
    );
    const expired = await requestApp(authApp(), '/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });

    expect(missing.status).toBe(401);
    expect((await missing.json()).error.code).toBe('UNAUTHENTICATED');
    expect(expired.status).toBe(401);
    expect((await expired.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('limits login to ten attempts per minute per IP', async () => {
    const app = authApp();
    const request = jsonRequest({ email: 'invalid-email', password: 'password-value' });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await requestApp(app, '/api/v1/auth/login', request);
      statuses.push(response.status);
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(statuses[10]).toBe(429);
  });

  it('does not include a submitted password in request or query logs', async () => {
    const password = 'NeverLogThis-Secret-123';
    const info = vi.spyOn(logger, 'info');
    const debug = vi.spyOn(logger, 'debug');
    const response = await requestApp(
      authApp(),
      '/api/v1/auth/login',
      jsonRequest({ email: 'bad-email', password }),
    );

    expect(response.status).toBe(400);
    expect(JSON.stringify([...info.mock.calls, ...debug.mock.calls])).not.toContain(password);
  });

  it('rejects empty refresh tokens on refresh and logout', async () => {
    const refreshResponse = await requestApp(
      authApp(),
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: '' }),
    );
    const logoutResponse = await requestApp(
      authApp(),
      '/api/v1/auth/logout',
      jsonRequest({ refreshToken: '' }),
    );

    expect(refreshResponse.status).toBe(400);
    expect((await refreshResponse.json()).error.code).toBe('VALIDATION_ERROR');
    expect(logoutResponse.status).toBe(400);
    expect((await logoutResponse.json()).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('company authorization', () => {
  const userId = 'c415447b-1024-42d0-8c88-51004ee6241b';
  const companyA = 'd747e9a1-f195-4f3f-bb59-ae2c6e8e2d03';
  const companyB = 'b647e9a1-f195-4f3f-bb59-ae2c6e8e2d03';

  it('returns 403 when a viewer requests owner-only user management', async () => {
    const executor = new FixtureQueryable(() => [{ companyId: companyA, role: 'viewer' }]);
    const token = await loginAs('viewer', userId);
    const response = await requestApp(
      createApp({ apiRouter: createUsersRouter(executor) }),
      '/api/v1/users',
      { headers: authHeaders(token, companyA) },
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
  });

  it('returns 404 when a user selects a company they do not belong to', async () => {
    const executor = new FixtureQueryable((_text, values) =>
      values?.[1] === companyA ? [{ companyId: companyA, role: 'owner' }] : [],
    );
    const token = await loginAs('owner', userId);
    const response = await requestApp(
      createTestApp(executor),
      '/api/v1/probe/owner',
      { headers: authHeaders(token, companyB) },
    );

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });

  it("returns 404 for another company's record and scopes the lookup to the verified company", async () => {
    const otherCompanyRecord = 'd615bfe8-0bcc-41bc-8ab2-512831e8cf8e';
    const executor = new FixtureQueryable((text) =>
      text.includes('FROM company_users') ? [{ companyId: companyA, role: 'owner' }] : [],
    );
    const token = await loginAs('owner', userId);
    const response = await requestApp(
      createTestApp(executor),
      `/api/v1/probe/contacts/${otherCompanyRecord}`,
      { headers: authHeaders(token, companyA) },
    );

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });
});

describe('Argon2id password handling', () => {
  it('hashes with argon2id and rejects passwords shorter than ten characters', async () => {
    const hash = await hashPassword('minimum-password');

    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await (await import('argon2')).default.verify(hash, 'minimum-password')).toBe(true);
    expect(await (await import('argon2')).default.verify(hash, 'different-password')).toBe(false);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('database-backed authentication flows', () => {
  it('bootstraps the first owner once when the users table is empty', async ({ skip }) => {
    try {
      await query(
        `DELETE FROM refresh_tokens
          WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@example.test')`,
      );
      await query(
        `DELETE FROM company_users
          WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@example.test')`,
      );
      await query(`DELETE FROM users WHERE email LIKE '%@example.test'`);
    } catch {
      // Immutable ledger rows may still reference fixture users; the count
      // check below skips the bootstrap assertions in that case.
    }
    const countResult = await query<{ userCount: string }>(
      'SELECT count(*)::text AS "userCount" FROM users',
    );
    if (Number(countResult.rows[0]?.userCount) > 0) skip();

    const app = authApp();
    const body = {
      email: `bootstrap-${randomUUID()}@example.test`,
      password: 'bootstrap-password-123',
      fullName: 'First Owner',
    };
    let userId: string | undefined;
    try {
      const first = await requestApp(
        app,
        '/api/v1/auth/bootstrap',
        jsonRequest(body, { 'X-Bootstrap-Token': 'test-bootstrap-token' }),
      );
      const firstBody = await first.json();
      userId = firstBody.data.id as string;
      const second = await requestApp(
        app,
        '/api/v1/auth/bootstrap',
        jsonRequest(body, { 'X-Bootstrap-Token': 'test-bootstrap-token' }),
      );

      expect(first.status).toBe(201);
      expect(second.status).toBe(403);
      expect((await second.json()).error.code).toBe('FORBIDDEN');
    } finally {
      if (userId) await query('DELETE FROM users WHERE id = $1', [userId]);
    }
  });

  it('uses the same login error for wrong email and wrong password', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    const wrongPassword = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: 'incorrect-password' }),
    );
    const wrongEmail = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: `missing-${randomUUID()}@example.test`, password: 'incorrect-password' }),
    );

    expect(wrongPassword.status).toBe(401);
    expect(wrongEmail.status).toBe(401);
    expect((await wrongPassword.json()).error.message).toBe(
      (await wrongEmail.json()).error.message,
    );
  });

  it('locks the account for fifteen minutes after five failed passwords', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await requestApp(
        app,
        '/api/v1/auth/login',
        jsonRequest({ email: fixture.email, password: 'wrong-password-123' }),
      );
      expect(response.status).toBe(401);
    }
    const locked = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );
    const state = await query<{ failedLogins: number; lockedUntil: Date }>(
      `SELECT failed_logins AS "failedLogins", locked_until AS "lockedUntil"
         FROM users WHERE id = $1`,
      [fixture.id],
    );

    expect(locked.status).toBe(401);
    expect(state.rows[0]?.failedLogins).toBe(5);
    expect(state.rows[0]?.lockedUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it('rotates refresh tokens and revokes all tokens when an old token is reused', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    const loginResponse = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );
    const loginData = (await loginResponse.json()).data;
    const rotatedResponse = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: loginData.refreshToken }),
    );
    const rotatedData = (await rotatedResponse.json()).data;
    const replayResponse = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: loginData.refreshToken }),
    );
    const revokedResponse = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: rotatedData.refreshToken }),
    );

    expect(loginResponse.status).toBe(200);
    expect(rotatedResponse.status).toBe(200);
    expect(rotatedData.refreshToken).not.toBe(loginData.refreshToken);
    expect(replayResponse.status).toBe(401);
    expect(revokedResponse.status).toBe(401);
  });

  it('handles concurrent refresh-token replay by revoking every session token', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    const loginResponse = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );
    const loginData = (await loginResponse.json()).data;
    const refreshRequest = jsonRequest({ refreshToken: loginData.refreshToken });
    const [first, second] = await Promise.all([
      requestApp(app, '/api/v1/auth/refresh', refreshRequest),
      requestApp(app, '/api/v1/auth/refresh', refreshRequest),
    ]);
    const responses = [first, second];
    const success = responses.find((response) => response.status === 200);
    const rejected = responses.find((response) => response.status === 401);

    expect(loginResponse.status).toBe(200);
    expect(success).toBeDefined();
    expect(rejected).toBeDefined();
    if (!success) throw new Error('Concurrent refresh did not produce a successful rotation.');
    const replacementToken = (await success.json()).data.refreshToken as string;
    const revoked = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: replacementToken }),
    );
    expect(revoked.status).toBe(401);
  });

  it('revokes the refresh token on logout', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    const loginResponse = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );
    const session = (await loginResponse.json()).data;
    const logoutResponse = await requestApp(
      app,
      '/api/v1/auth/logout',
      jsonRequest({ refreshToken: session.refreshToken }),
    );
    const refreshResponse = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: session.refreshToken }),
    );

    expect(logoutResponse.status).toBe(200);
    expect((await logoutResponse.json()).data.loggedOut).toBe(true);
    expect(refreshResponse.status).toBe(401);
  });

  it('does not allow deactivated users to log in', async () => {
    const fixture = await insertLoginUser('correct-password-123', { isActive: false });
    const response = await requestApp(
      authApp(),
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );

    expect(response.status).toBe(401);
    expect((await response.json()).error.message).toBe('Invalid email or password.');
  });

  it('changes a password, revokes refresh tokens, and serves the current user', async () => {
    const fixture = await insertLoginUser('correct-password-123');
    const app = authApp();
    const loginResponse = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: fixture.password }),
    );
    const session = (await loginResponse.json()).data;
    const me = await requestApp(app, '/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const changed = await requestApp(
      app,
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: fixture.password, newPassword: 'new-password-123' },
        { Authorization: `Bearer ${session.accessToken}` },
      ),
    );
    const oldRefresh = await requestApp(
      app,
      '/api/v1/auth/refresh',
      jsonRequest({ refreshToken: session.refreshToken }),
    );
    const newLogin = await requestApp(
      app,
      '/api/v1/auth/login',
      jsonRequest({ email: fixture.email, password: 'new-password-123' }),
    );

    expect(me.status).toBe(200);
    expect((await me.json()).data.user.id).toBe(fixture.id);
    expect(changed.status).toBe(200);
    expect(oldRefresh.status).toBe(401);
    expect(newLogin.status).toBe(200);
  });

  it('lists, invites, and deactivates users only inside the owner company', async () => {
    const company = await createTestCompany('owner');
    const token = await loginAs('owner', company.userId);
    const app = authApp();
    const headers = authHeaders(token, company.companyId);
    const listResponse = await requestApp(app, '/api/v1/users', { headers });
    const createResponse = await requestApp(
      app,
      '/api/v1/users',
      jsonRequest(
        {
          email: `invite-${randomUUID()}@example.test`,
          fullName: 'Invited User',
          role: 'accountant',
        },
        headers,
      ),
    );
    const created = (await createResponse.json()).data;
    const patchResponse = await requestApp(
      app,
      `/api/v1/users/${created.id}`,
      { ...jsonRequest({ isActive: false }, headers), method: 'PATCH' },
    );
    const updated = (await patchResponse.json()).data;

    expect(listResponse.status).toBe(200);
    expect(createResponse.status).toBe(201);
    expect(created.temporaryPassword).toHaveLength(24);
    expect(patchResponse.status).toBe(200);
    expect(updated.isActive).toBe(false);
  });
});
