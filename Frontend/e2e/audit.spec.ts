import { test, expect } from './fixtures';
import { apiGet, apiPost, loginAndInject, step, USERS, API, gotoApp } from './helpers';

test.describe('audit', () => {
  test('actions appear in activity log with the right user', async ({ page, request, e2eLog }) => {
    const owner = await loginAndInject(page, request, USERS.owner);
    const marker = `E2E-AUDIT-${Date.now()}`;

    await step(e2eLog, 'perform a create + edit as owner', async () => {
      const c = await apiPost(request, '/contacts', owner.accessToken, {
        type: 'client', name: marker, email: `${marker.toLowerCase()}@e2e.test`,
      }, owner.companyId);
      expect(c.status).toBeLessThan(300);
      const id = c.data.id;
      const p = await request.patch(`${API}/api/v1/contacts/${id}`, {
        headers: { authorization: `Bearer ${owner.accessToken}`, 'x-company-id': owner.companyId, 'content-type': 'application/json' },
        data: { phone: '+255700000001' },
      });
      expect(p.ok()).toBeTruthy();
    });

    await step(e2eLog, 'activity log shows entries for owner', async () => {
      const audit = await apiGet(request, `/audit?limit=50`, owner.accessToken, owner.companyId);
      const entries = Array.isArray(audit) ? audit : (audit.entries ?? audit.items ?? []);
      const hit = (Array.isArray(entries) ? entries : []).some(
        (e: any) => e.userEmail === USERS.owner || /owner/i.test(e.userName ?? ''),
      );
      expect(hit).toBeTruthy();
    });

    await step(e2eLog, 'audit UI lists recent activity', async () => {
      await gotoApp(page, '/audit');
      await expect(page.getByText(/activity|audit|log/i).first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(USERS.owner).or(page.getByText(/owner/i)).first()).toBeVisible({ timeout: 20_000 });
    });

    await step(e2eLog, 'entity history endpoint returns changes', async () => {
      const contacts = await apiGet(request, `/contacts?q=${encodeURIComponent(marker)}`, owner.accessToken, owner.companyId);
      const contact = (contacts.items ?? contacts).find((c: any) => c.name === marker);
      expect(contact).toBeTruthy();
      const hist = await apiGet(request, `/audit/history/contacts/${contact.id}`, owner.accessToken, owner.companyId);
      const entries = hist.entries ?? hist;
      expect(Array.isArray(entries) ? entries.length : 0).toBeGreaterThan(0);
    });
  });
});
