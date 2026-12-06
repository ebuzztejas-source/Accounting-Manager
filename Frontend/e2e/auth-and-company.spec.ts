import { test, expect } from './fixtures';
import { apiLogin, uiLogin, USERS, step, gotoApp } from './helpers';

test.describe('auth-and-company', () => {
  test('login, wrong password, company switch, sign out', async ({ page, e2eLog }) => {
    await step(e2eLog, 'wrong password shows error', async () => {
      await page.goto('/login');
      await page.getByLabel(/email/i).fill(USERS.owner);
      await page.getByLabel(/password/i).fill('WrongPassword999');
      await page.getByRole('button', { name: /sign in|log in/i }).click();
      await expect(page.getByText(/invalid email or password/i)).toBeVisible({ timeout: 20_000 });
      await expect(page).toHaveURL(/\/login/);
    });

    await step(e2eLog, 'owner login reaches app', async () => {
      await uiLogin(page, USERS.owner);
      await expect(page).not.toHaveURL(/\/login/);
      // If the company picker is shown, open the company books.
      if (page.url().includes('/select-company')) {
        await page.getByRole('button', { name: /open company books/i }).click();
        await page.waitForURL((u) => !u.pathname.includes('/select-company'), { timeout: 20_000 });
      }
    });

    await step(e2eLog, 'switch company screen lists company', async () => {
      // open user menu → Switch company screen
      await page.getByRole('button', { name: /E2E owner/i }).first().click();
      await page.getByRole('button', { name: /switch company screen/i }).click();
      await expect(page).toHaveURL(/\/select-company/);
      await expect(page.getByRole('heading', { name: 'E2E Test Co' })).toBeVisible();
    });

    await step(e2eLog, 'sign out returns to login', async () => {
      await gotoApp(page, '/');
      await page.getByRole('button', { name: /E2E owner/i }).first().click();
      await page.getByRole('button', { name: /^sign out$/i }).click();
      await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
    });
  });

  test('expired token triggers refresh and keeps session', async ({ page, request, e2eLog }) => {
    const session = await apiLogin(request, USERS.owner);
    // Refresh tokens rotate single-use: step 1 consumes session.refreshToken and
    // the response carries the NEXT token, which is what the app must bootstrap with.
    let liveRefreshToken = session.refreshToken;
    await step(e2eLog, 'refresh endpoint returns new tokens', async () => {
      const res = await request.post(`${process.env.E2E_API_URL ?? 'http://localhost:4000'}/api/v1/auth/refresh`, {
        data: { refreshToken: session.refreshToken },
      });
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      const d = body.data ?? body;
      expect(d.accessToken).toBeTruthy();
      liveRefreshToken = d.refreshToken ?? liveRefreshToken;
    });

    await step(e2eLog, 'app bootstraps from stored refresh token', async () => {
      await page.addInitScript(
        ({ rt, cid }) => {
          // Seed once — the app rotates the token on bootstrap; re-seeding the
          // old value on later navigations would restore a revoked token.
          if (!sessionStorage.getItem('tas_refresh_token')) {
            sessionStorage.setItem('tas_refresh_token', rt);
          }
          localStorage.setItem('tas_last_company_id', cid);
        },
        { rt: liveRefreshToken, cid: session.companies[0]!.id },
      );
      await gotoApp(page, '/');
      await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
    });
  });
});
