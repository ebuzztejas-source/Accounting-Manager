import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './fixtures';

export const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'E2eTest#2024';

export const USERS = {
  owner: 'owner@e2e.test',
  accountant: 'accountant@e2e.test',
  dataEntry: 'dataentry@e2e.test',
  hrPayroll: 'hr@e2e.test',
  viewer: 'viewer@e2e.test',
} as const;

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; fullName: string };
  companies: Array<{ id: string; name: string; role: string }>;
}

export async function apiLogin(
  request: APIRequestContext,
  email: string,
  password: string = E2E_PASSWORD,
): Promise<LoginResult> {
  let res = await request.post(`${API}/api/v1/auth/login`, {
    data: { email, password },
  });
  // Login endpoint is rate-limited (10/min); back off once on 429.
  if (res.status() === 429) {
    await new Promise((r) => setTimeout(r, 62_000));
    res = await request.post(`${API}/api/v1/auth/login`, {
      data: { email, password },
    });
  }
  if (!res.ok()) {
    throw new Error(`login failed for ${email}: ${res.status()} ${await res.text()}`);
  }
  const body = await res.json();
  return body.data ?? body;
}

export function authHeaders(token: string, companyId?: string): Record<string, string> {
  const h: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${token}`,
  };
  if (companyId) h['x-company-id'] = companyId;
  return h;
}

export async function apiGet<T = any>(
  request: APIRequestContext,
  path: string,
  token: string,
  companyId?: string,
): Promise<T> {
  const res = await request.get(`${API}/api/v1${path}`, { headers: authHeaders(token, companyId) });
  if (!res.ok()) throw new Error(`GET ${path} -> ${res.status()}: ${await res.text()}`);
  const body = await res.json();
  return body.data ?? body;
}

export async function apiPost<T = any>(
  request: APIRequestContext,
  path: string,
  token: string,
  body: unknown,
  companyId?: string,
  idempotencyKey?: string,
): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  const headers = authHeaders(token, companyId);
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await request.post(`${API}/api/v1${path}`, { headers, data: body });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* binary */ }
  return { status: res.status(), data: data?.data ?? data, headers: res.headers() };
}

/**
 * In-app navigation that waits for the session bootstrap (auth/refresh) to
 * settle. Refresh tokens rotate single-use — navigating away mid-refresh can
 * strand the session, so always let network go idle first.
 */
export async function gotoApp(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
}

/** Log in through the real UI. Waits until the app leaves /login. */
export async function uiLogin(page: Page, email: string, password: string = E2E_PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: /sign in|log in|login/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
}

/**
 * Fast session injection for non-auth flows: stores the refresh token in
 * sessionStorage + company id in localStorage, then lets the app bootstrap
 * via POST /auth/refresh. No UI login needed.
 */
export async function injectSession(
  page: Page,
  session: { refreshToken: string; companyId: string },
): Promise<void> {
  await page.addInitScript(
    ({ refreshToken, companyId }) => {
      try {
        // Only seed the refresh token once — it rotates on every refresh,
        // so overwriting it on later navigations would restore a revoked token.
        if (!sessionStorage.getItem('tas_refresh_token')) {
          sessionStorage.setItem('tas_refresh_token', refreshToken);
        }
        localStorage.setItem('tas_last_company_id', companyId);
      } catch { /* ignore */ }
    },
    session,
  );
  await page.goto('/');
  // Wait until authenticated shell renders (sidebar/nav visible) or dashboard loads.
  await expect(page.getByRole('navigation').or(page.getByRole('banner')).first()).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
}

/** Login via API then inject the session — returns the login payload. */
export async function loginAndInject(page: Page, request: APIRequestContext, email: string) {
  const session = await apiLogin(request, email);
  const companyId = session.companies[0]?.id;
  if (!companyId) throw new Error(`no company for ${email}`);
  await injectSession(page, { refreshToken: session.refreshToken, companyId });
  return { ...session, companyId };
}

/** Wrap a block in a numbered STEP log entry. */
export async function step<T>(log: import('./fixtures').FlowLog, title: string, fn: () => Promise<T>): Promise<T> {
  return test.step(title, async () => {
    log.step += 1;
    log.currentStep = title;
    log.line(`STEP ${log.step}: ${title}`);
    return fn();
  });
}
