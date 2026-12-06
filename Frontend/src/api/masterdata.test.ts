// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API, mockServer, ok, err } from '../test/msw';

vi.stubEnv('VITE_USE_MOCK', 'false');
vi.stubEnv('VITE_MOCK_MODULES', '');

const COMPANIES = {
  compA: '11111111-1111-4111-8111-111111111111',
  compB: '22222222-2222-4222-8222-222222222222',
};

const contactView = (over: Record<string, unknown> = {}) => ({
  id: 'c-1',
  companyId: COMPANIES.compA,
  type: 'client',
  name: 'Acme Ltd',
  tin: '123-456-789',
  vrn: 'VRN-1',
  contactPerson: null,
  phone: '+255700000001',
  email: 'ap@acme.co.tz',
  address: 'Dar',
  paymentTermsDays: 30,
  notes: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  ...over,
});

const projectView = (over: Record<string, unknown> = {}) => ({
  id: 'p-1',
  companyId: COMPANIES.compA,
  code: 'PRJ-001',
  name: 'Warehouse',
  clientId: 'c-1',
  clientName: 'Acme Ltd',
  status: 'active',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  budgetAmount: '200.00',
  notes: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const accountView = (over: Record<string, unknown> = {}) => ({
  id: 'a-1',
  companyId: COMPANIES.compA,
  code: '1000',
  name: 'Cash',
  type: 'asset',
  subtype: 'Current Asset',
  parentId: null,
  systemKey: 'cash',
  isSystem: true,
  isActive: true,
  description: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const companyView = (over: Record<string, unknown> = {}) => ({
  id: COMPANIES.compA,
  name: 'MLIMA Construction',
  legalName: null,
  tin: 'TIN-1',
  vrn: 'VRN-1',
  address: 'Dar',
  city: 'Dar es Salaam',
  country: 'TZ',
  phone: null,
  email: null,
  logoKey: null,
  letterheadKey: null,
  baseCurrency: 'TZS',
  defaultVatRate: '18',
  fiscalYearStartMonth: 7,
  lockDate: '2026-03-31',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const server = mockServer([]);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

async function mod() {
  return {
    contacts: await import('./contacts'),
    projects: await import('./projects'),
    accounting: await import('./accounting'),
    settings: await import('./settings'),
    companies: await import('./companies'),
  };
}

describe('master data — real API contract', () => {
  it('listContacts sends q/type/limit/cursor and maps backend view', async () => {
    const { listContacts } = (await mod()).contacts;
    let seenUrl = '';
    server.use(
      http.get(`${API}/contacts`, ({ request }) => {
        seenUrl = request.url;
        return ok([contactView()]);
      })
    );
    const res = await listContacts({ companyId: COMPANIES.compA, type: 'client', search: 'acme', limit: 10 });
    expect(seenUrl).toContain('q=acme');
    expect(seenUrl).toContain('type=client');
    expect(seenUrl).toContain('limit=10');
    expect(res.items[0]).toMatchObject({ id: 'c-1', name: 'Acme Ltd', tin: '123-456-789', type: 'client' });
  });

  it('createContact posts backend-shaped body and surfaces meta.warnings', async () => {
    const { createContact } = (await mod()).contacts;
    let body: Record<string, unknown> = {};
    server.use(
      http.post(`${API}/contacts`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { data: contactView(), meta: { warnings: ['Duplicate TIN 123-456-789 already exists'] } },
          { status: 201 }
        );
      })
    );
    const { contact, warnings } = await createContact(COMPANIES.compA, {
      type: 'client',
      name: 'Acme Ltd',
      tin: '123-456-789',
      phone: '',
      email: '',
      address: '',
      creditLimit: '0.00',
    });
    expect(body).toMatchObject({ type: 'client', name: 'Acme Ltd', tin: '123-456-789', paymentTermsDays: 30 });
    expect(body).not.toHaveProperty('creditLimit');
    expect(contact.name).toBe('Acme Ltd');
    expect(warnings[0]).toContain('Duplicate TIN');
  });

  it('updateContact PATCHes only provided fields; deactivateContact posts to deactivate', async () => {
    const { updateContact, deactivateContact } = (await mod()).contacts;
    const bodies: unknown[] = [];
    server.use(
      http.patch(`${API}/contacts/c-1`, async ({ request }) => {
        bodies.push(await request.json());
        return ok(contactView({ name: 'Acme Renamed' }));
      }),
      http.post(`${API}/contacts/c-1/deactivate`, () => ok(contactView({ isActive: false })))
    );
    const updated = await updateContact('c-1', { name: 'Acme Renamed' });
    expect(bodies[0]).toEqual({ name: 'Acme Renamed' });
    expect(updated.name).toBe('Acme Renamed');
    const deactivated = await deactivateContact('c-1');
    expect(deactivated.isActive).toBe(false);
  });

  it('listProjects follows nextCursor pages and returns every row once', async () => {
    const { listProjects } = (await mod()).projects;
    const seen: string[] = [];
    server.use(
      http.get(`${API}/projects`, ({ request }) => {
        const url = new URL(request.url);
        const cursor = url.searchParams.get('cursor');
        seen.push(cursor ?? 'first');
        if (!cursor) {
          return HttpResponse.json({ data: [projectView({ id: 'p-1' })], meta: { nextCursor: 'cur-2' } });
        }
        return HttpResponse.json({ data: [projectView({ id: 'p-2', code: 'PRJ-002' })], meta: { nextCursor: null } });
      })
    );
    const projects = await listProjects(COMPANIES.compA);
    expect(projects.map((p) => p.id)).toEqual(['p-1', 'p-2']);
    expect(seen).toEqual(['first', 'cur-2']);
  });

  it('getProject merges sites and getProjectSummary returns API numbers verbatim', async () => {
    const { getProject, getProjectSummary } = (await mod()).projects;
    server.use(
      http.get(`${API}/projects/p-1`, () => ok(projectView())),
      http.get(`${API}/projects/p-1/sites`, () =>
        ok([{ id: 's-1', companyId: COMPANIES.compA, projectId: 'p-1', name: 'Site A', location: 'Arusha', isActive: true, createdAt: '', updatedAt: '' }])
      ),
      http.get(`${API}/projects/p-1/summary`, () =>
        ok({ projectId: 'p-1', income: '1500.50', expenses: '425.25', profit: '1075.25', budgetAmount: '2000.00', budgetUsedPct: 21.26 })
      )
    );
    const project = await getProject('p-1');
    expect(project.sites).toHaveLength(1);
    expect(project.sites[0]).toMatchObject({ name: 'Site A', location: 'Arusha', status: 'active' });
    const summary = await getProjectSummary('p-1');
    expect(summary).toEqual({
      projectId: 'p-1',
      income: '1500.50',
      expenses: '425.25',
      profit: '1075.25',
      budgetAmount: '2000.00',
      budgetUsedPct: 21.26,
    });
  });

  it('maps backend 422 details onto ApiClientError payload', async () => {
    const { createContact } = (await mod()).contacts;
    server.use(
      http.post(`${API}/contacts`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Contact name is required',
              requestId: 'req-422',
              layer: 'route/validation',
              details: { fields: { name: 'Name is required' } },
            },
          },
          { status: 422 }
        )
      )
    );
    await expect(
      createContact(COMPANIES.compA, { type: 'client', name: '', tin: '', phone: '', email: '', address: '', creditLimit: '0' })
    ).rejects.toMatchObject({
      status: 422,
      payload: { code: 'VALIDATION_ERROR', requestId: 'req-422', details: { fields: { name: 'Name is required' } } },
    });
  });

  it('deleteAccount surfaces the 409 CONFLICT for accounts with ledger lines', async () => {
    const { deleteAccount } = (await mod()).accounting;
    server.use(
      http.delete(`${API}/accounts/a-1`, () =>
        err(409, 'CONFLICT', 'Accounts with ledger lines cannot be deleted; deactivate it instead.', 'req-409')
      )
    );
    await expect(deleteAccount('a-1')).rejects.toMatchObject({
      status: 409,
      payload: { code: 'CONFLICT', message: expect.stringContaining('deactivate it instead') },
    });
  });

  it('saveAccount sends backend field names (subType→subtype, active→isActive)', async () => {
    const { saveAccount } = (await mod()).accounting;
    let body: Record<string, unknown> = {};
    server.use(
      http.post(`${API}/accounts`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return ok(accountView({ isSystem: false }));
      })
    );
    await saveAccount(COMPANIES.compA, { code: '5250', name: 'Fees', type: 'expense', subType: 'Operating', active: true });
    expect(body).toMatchObject({ code: '5250', name: 'Fees', type: 'expense', subtype: 'Operating', isActive: true });
    expect(body).not.toHaveProperty('subType');
    expect(body).not.toHaveProperty('active');
  });

  it('updateCompanySettings sends lockDate+reason to the lock-date endpoint', async () => {
    const { updateCompanySettings } = (await mod()).companies;
    const calls: { url: string; body: unknown }[] = [];
    server.use(
      http.patch(`${API}/companies/${COMPANIES.compA}`, async ({ request }) => {
        calls.push({ url: request.url, body: await request.json() });
        return ok(companyView());
      }),
      http.post(`${API}/companies/${COMPANIES.compA}/lock-date`, async ({ request }) => {
        calls.push({ url: request.url, body: await request.json() });
        return ok(companyView({ lockDate: '2026-02-28' }));
      })
    );
    await updateCompanySettings(COMPANIES.compA, {
      name: 'MLIMA Construction',
      periodLockDate: '2026-02-28',
      lockReason: 'April VAT correction',
    });
    const lockCall = calls.find((c) => c.url.includes('lock-date'));
    expect(lockCall?.body).toEqual({ lockDate: '2026-02-28', reason: 'April VAT correction' });
    const patchCall = calls.find((c) => !c.url.includes('lock-date'));
    expect(patchCall?.body).not.toHaveProperty('periodLockDate');
    expect(patchCall?.body).not.toHaveProperty('lockReason');
  });

  it('saveTaxRate posts {name, rate, isDefault} to /tax-rates', async () => {
    const { saveTaxRate } = (await mod()).settings;
    let body: Record<string, unknown> = {};
    server.use(
      http.post(`${API}/tax-rates`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return ok({ id: 't-1', companyId: COMPANIES.compA, name: 'VAT 18%', rate: '18.00', isDefault: true, isActive: true, createdAt: '', updatedAt: '' });
      })
    );
    const rate = await saveTaxRate({ name: 'VAT 18%', rate: '18.00', code: '', isDefault: true, active: true });
    expect(body).toEqual({ name: 'VAT 18%', rate: '18.00', isDefault: true });
    expect(rate).toMatchObject({ name: 'VAT 18%', rate: '18.00', isDefault: true, active: true });
  });

  it('sends X-Company-Id from localStorage so a company switch isolates data', async () => {
    const { listContacts } = (await mod()).contacts;
    const headersSeen: (string | null)[] = [];
    server.use(
      http.get(`${API}/contacts`, ({ request }) => {
        headersSeen.push(request.headers.get('X-Company-Id'));
        const cid = request.headers.get('X-Company-Id');
        return ok([contactView({ id: cid === COMPANIES.compB ? 'c-b' : 'c-a', companyId: cid ?? '' })]);
      })
    );
    localStorage.setItem('tas_last_company_id', COMPANIES.compA);
    const a = await listContacts({ companyId: COMPANIES.compA });
    localStorage.setItem('tas_last_company_id', COMPANIES.compB);
    const b = await listContacts({ companyId: COMPANIES.compB });
    expect(headersSeen).toEqual([COMPANIES.compA, COMPANIES.compB]);
    expect(a.items[0].id).toBe('c-a');
    expect(b.items[0].id).toBe('c-b');
  });
});
