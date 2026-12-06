import { test, expect } from './fixtures';
import { loginAndInject, step, USERS, gotoApp } from './helpers';

// Mirrors src/auth/permissions.ts ROLE_PERMISSIONS (verified against the real map).
const GUARDED: Array<{ path: string; perm: string; roles: string[] }> = [
  { path: '/payroll/employees', perm: 'manage_payroll', roles: ['owner', 'accountant', 'hrPayroll'] },
  { path: '/payroll/runs', perm: 'manage_payroll', roles: ['owner', 'accountant', 'hrPayroll'] },
  { path: '/settings/company', perm: 'manage_settings', roles: ['owner', 'accountant'] },
  { path: '/settings/users', perm: 'manage_users', roles: ['owner'] },
  { path: '/settings/tax-rates', perm: 'manage_settings', roles: ['owner', 'accountant'] },
  { path: '/reports', perm: 'view_reports', roles: ['owner', 'accountant', 'dataEntry', 'hrPayroll'] },
  { path: '/exports', perm: 'reports.export', roles: ['owner', 'accountant', 'hrPayroll'] },
  { path: '/audit', perm: 'view_audit', roles: ['owner', 'accountant', 'hrPayroll'] },
  { path: '/backups', perm: 'view_audit', roles: ['owner', 'accountant', 'hrPayroll'] },
];

test.describe('permissions', () => {
  for (const who of [
    { key: 'viewer', email: USERS.viewer, label: 'Viewer' },
    { key: 'dataEntry', email: USERS.dataEntry, label: 'Data Entry' },
    { key: 'hrPayroll', email: USERS.hrPayroll, label: 'HR & Payroll' },
    { key: 'accountant', email: USERS.accountant, label: 'Accountant' },
  ] as const) {
    test(`${who.label} sees allowed pages and is blocked from forbidden URLs`, async ({ page, request, e2eLog }) => {
      await step(e2eLog, `${who.label} login`, async () => {
        await loginAndInject(page, request, who.email);
        await expect(page).not.toHaveURL(/\/login/);
      });

      await step(e2eLog, 'permission matrix on guarded routes', async () => {
        for (const g of GUARDED) {
          const allowed = g.roles.includes(who.key);
          await gotoApp(page, g.path);
          // either the page renders content, or RequirePermission shows a denial/redirect
          const denied = page.getByText(/access restricted|permission|not authorized|access denied|forbidden/i);
          const landed = page.url();
          if (allowed) {
            await expect(denied).not.toBeVisible({ timeout: 8_000 });
          } else {
            // forbidden: either redirected away or denial message visible
            const denialVisible = await denied
              .first()
              .waitFor({ state: 'visible', timeout: 5_000 })
              .then(() => true)
              .catch(() => false);
            const isDenied =
              denialVisible || !landed.includes(g.path);
            expect(isDenied, `${who.label} should not access ${g.path}`).toBeTruthy();
          }
        }
      });
    });
  }
});
