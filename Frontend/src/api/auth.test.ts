// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http } from 'msw';
import { API, authPayload, err, mockServer, ok } from '../test/msw';
import {
  ensureFreshAccessToken,
  login,
  logoutSession,
  refreshSession,
  setSessionExpiredHandler,
} from './auth';
import { apiRequest } from './client';
import { clearSession, getAccessToken, getRefreshToken, setSessionTokens } from '../auth/session';

const server = mockServer([]);

beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  clearSession();
  sessionStorage.clear();
  localStorage.clear();
  setSessionExpiredHandler(null);
});
afterAll(() => server.close());

describe('auth API', () => {
  it('login returns tokens, user and companies', async () => {
    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        const body = (await request.json()) as { email: string; password: string };
        expect(body.email).toBe('amina@example.com');
        expect(body.password).toBe('secret123');
        return ok(authPayload());
      }),
    );
    const res = await login('amina@example.com', 'secret123');
    expect(res.accessToken).toBe('at-test-1');
    expect(res.companies).toHaveLength(2);
    expect(res.user.fullName).toBe('Amina Mwakyusa');
  });

  it('login failure surfaces the backend error (invalid credentials / locked)', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        err(401, 'UNAUTHENTICATED', 'Invalid email or password.', 'req-login-fail'),
      ),
    );
    await expect(login('a@b.com', 'wrong')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
      requestId: 'req-login-fail',
    });
  });

  it('refresh rotates tokens', async () => {
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        ok(authPayload({ accessToken: 'at-2', refreshToken: 'rt-2' })),
      ),
    );
    const res = await refreshSession('rt-test-1');
    expect(res.accessToken).toBe('at-2');
    expect(res.refreshToken).toBe('rt-2');
  });

  it('logout is best-effort', async () => {
    server.use(http.post(`${API}/auth/logout`, () => ok({ loggedOut: true })));
    await expect(logoutSession('rt-x')).resolves.toEqual({ loggedOut: true });
    server.use(http.post(`${API}/auth/logout`, () => err(500, 'INTERNAL', 'boom')));
    await expect(logoutSession('rt-x')).resolves.toEqual({ loggedOut: false });
  });
});

describe('single-flight token refresh', () => {
  it('3 parallel 401 recoveries cause exactly ONE refresh call', async () => {
    sessionStorage.setItem('tas_refresh_token', 'rt-parallel');
    let refreshCalls = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1;
        return ok(authPayload({ accessToken: 'at-fresh', refreshToken: 'rt-fresh' }));
      }),
    );
    const [a, b, c] = await Promise.all([
      ensureFreshAccessToken(),
      ensureFreshAccessToken(),
      ensureFreshAccessToken(),
    ]);
    expect(refreshCalls).toBe(1);
    expect(a).toBe('at-fresh');
    expect(b).toBe('at-fresh');
    expect(c).toBe('at-fresh');
    expect(getAccessToken()).toBe('at-fresh');
    expect(getRefreshToken()).toBe('rt-fresh');
  });

  it('refresh failure clears the session and notifies', async () => {
    sessionStorage.setItem('tas_refresh_token', 'rt-dead');
    const onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    server.use(http.post(`${API}/auth/refresh`, () => err(401, 'UNAUTHENTICATED', 'expired')));
    const token = await ensureFreshAccessToken();
    expect(token).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(getRefreshToken()).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it('apiRequest retries once after a 401 using the refreshed token', async () => {
    setSessionTokens('at-stale', 'rt-stale');
    sessionStorage.setItem('tas_refresh_token', 'rt-stale');
    let meCalls = 0;
    let refreshCalls = 0;
    const seenAuth: string[] = [];
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1;
        return ok(authPayload({ accessToken: 'at-new', refreshToken: 'rt-new' }));
      }),
      http.get(`${API}/auth/me`, ({ request }) => {
        meCalls += 1;
        seenAuth.push(request.headers.get('authorization') ?? '');
        if (meCalls === 1) return err(401, 'UNAUTHENTICATED', 'token expired');
        return ok({ user: { id: 'u', email: 'e', fullName: 'N' }, companies: [] });
      }),
    );
    const res = await apiRequest({ method: 'GET', url: '/api/v1/auth/me' });
    expect(res.data).toBeTruthy();
    expect(refreshCalls).toBe(1);
    expect(meCalls).toBe(2);
    expect(seenAuth[0]).toContain('at-stale');
    expect(seenAuth[1]).toContain('at-new');
  });
});

describe('company context', () => {
  it('sends X-Company-Id from localStorage on real calls', async () => {
    localStorage.setItem('tas_last_company_id', 'comp-abc-123');
    let seenCompany: string | null = null;
    let seenRequestId: string | null = null;
    server.use(
      http.get(`${API}/companies`, ({ request }) => {
        seenCompany = request.headers.get('x-company-id');
        seenRequestId = request.headers.get('x-request-id');
        return ok([]);
      }),
    );
    await apiRequest({ method: 'GET', url: '/api/v1/companies' });
    expect(seenCompany).toBe('comp-abc-123');
    expect(seenRequestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
