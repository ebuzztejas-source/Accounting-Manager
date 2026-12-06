// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { API, err, mockServer, ok } from '../test/msw';

// IMPORTANT: stub env BEFORE any app module loads client.ts — all app imports
// below are dynamic for that reason.
vi.stubEnv('VITE_USE_MOCK', 'false');

const server = mockServer([]);

// Dynamically-loaded app modules (populated in beforeAll).
let AuthContext: typeof import('../auth/AuthContext').AuthContext;
let ToastProvider: typeof import('../components/Toast').ToastProvider;
let clearSession: typeof import('../auth/session').clearSession;

beforeAll(async () => {
  server.listen();
  ({ AuthContext } = await import('../auth/AuthContext'));
  ({ ToastProvider } = await import('../components/Toast'));
  ({ clearSession } = await import('../auth/session'));
});
afterEach(() => {
  server.resetHandlers();
  cleanup();
  clearSession();
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
});
afterAll(() => server.close());

function qc() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

const fakeAuth = (overrides: Record<string, unknown> = {}) => ({
  isAuthenticated: true,
  isLoading: false,
  user: { id: 'u1', name: 'Test User', email: 't@e.com', role: 'owner' },
  companies: [{ id: 'comp-1', name: 'Co', role: 'owner' }],
  companyId: 'comp-1',
  setCompanyId: () => undefined,
  setRole: () => undefined,
  devRole: null,
  isMockMode: false,
  signIn: async () => undefined,
  signOut: async () => undefined,
  changePassword: async () => undefined,
  sessionMessage: null,
  clearSessionMessage: () => undefined,
  can: () => true,
  ...overrides,
});

function wrap(ui: React.ReactElement, route = '/') {
  return render(
    <AuthContext.Provider value={fakeAuth() as never}>
      <QueryClientProvider client={qc()}>
        <ToastProvider>
          <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

const trialBalancePayload = {
  asOf: '2026-12-31',
  projectId: null,
  accounts: [
    { accountId: 'a1', code: '1000', name: 'Bank', type: 'asset', debit: '1000.00', credit: '0.00' },
    { accountId: 'a2', code: '4000', name: 'Sales', type: 'income', debit: '0.00', credit: '1000.00' },
  ],
  totals: { debit: '1000.00', credit: '1000.00' },
  isBalanced: true,
};

const balanceSheetPayload = {
  asOf: '2026-12-31',
  assets: [{ code: '1000', name: 'Bank', amount: '5000.00' }],
  totalAssets: '5000.00',
  liabilities: [],
  totalLiabilities: '0.00',
  equity: [{ code: 'EARNINGS', name: 'Current and prior earnings', amount: '5000.00' }],
  totalEquity: '5000.00',
  isBalanced: true,
};

// ---------------------------------------------------------------------------
// Reports — balanced indicator + URL-synced filters
// ---------------------------------------------------------------------------

describe('I6 — reports: balanced flag & URL filters', () => {
  it('trial balance shows Balanced from API isBalanced=true and false when unbalanced', async () => {
    const { generateReport } = await import('../api/reports');
    server.use(
      http.get(`${API}/reports/trial-balance`, () => ok(trialBalancePayload)),
      http.get(`${API}/reports/balance-sheet`, () =>
        ok({ ...balanceSheetPayload, totalEquity: '4000.00', isBalanced: false })),
    );
    const tb = await generateReport('trial-balance', { companyId: 'comp-1', to: '2026-12-31' });
    expect(tb.balanced).toBe(true);
    const bs = await generateReport('balance-sheet', { companyId: 'comp-1', to: '2026-12-31' });
    expect(bs.balanced).toBe(false);
    expect(bs.sections[0].rows[0].col1).toBe('5000.00');
  });

  it('changing the To date updates the URL and the request query', async () => {
    const { ReportViewerPage } = await import('../features/reports/ReportViewerPage');
    const seen: string[] = [];
    server.use(
      http.get(`${API}/projects`, () => ok([])),
      http.get(`${API}/reports/trial-balance`, ({ request }) => {
        seen.push(request.url);
        return ok(trialBalancePayload);
      }),
    );
    let lastSearch = '';
    function Probe() {
      lastSearch = useLocation().search;
      return null;
    }
    wrap(
      <Routes>
        <Route path="/reports/:reportKey" element={<><ReportViewerPage /><Probe /></>} />
      </Routes>,
      '/reports/trial-balance',
    );
    await waitFor(() => expect(seen.length).toBeGreaterThan(0), { timeout: 5000 });
    expect(seen[0]).toContain('asOf=');

    const toInput = await screen.findByLabelText('To date');
    fireEvent.change(toInput, { target: { value: '2026-06-30' } });
    await waitFor(() => expect(lastSearch).toContain('to=2026-06-30'), { timeout: 5000 });
    await waitFor(() =>
      expect(seen.some((u) => u.includes('asOf=2026-06-30'))).toBe(true),
      { timeout: 5000 },
    );
    await screen.findByText('Balanced');
  });
});

// ---------------------------------------------------------------------------
// Dashboard — widget independence
// ---------------------------------------------------------------------------

describe('I6 — dashboard widget isolation', () => {
  it('a failing widget does not blank the dashboard', async () => {
    const { DashboardPage } = await import('../features/dashboard/DashboardPage');
    server.use(
      http.get(`${API}/reports/balances-owed`, () => err(500, 'INTERNAL', 'boom')),
      http.get(`${API}/reports/profit-loss`, () =>
        ok({ totalIncome: '100.00', totalCost: '10.00', totalExpenses: '5.00', netProfit: '85.00' })),
      http.get(`${API}/reports/cash-position`, () =>
        ok({ accounts: [{ accountId: 'a1', code: '1110', name: 'CRDB', balance: '250.00' }], total: '250.00' })),
      http.get(`${API}/dashboard`, () =>
        ok({
          salesExpenseSeries: [{ month: '2026-12-01', sales: '100.00', expenses: '15.00' }],
          profitByProject: [],
          overdueInvoices: [],
        })),
      http.get(`${API}/audit`, () => ok([])),
    );
    wrap(
      <Routes>
        <Route path="/" element={<DashboardPage />} />
      </Routes>,
      '/',
    );
    await screen.findByText('Receivables & payables failed to load', {}, { timeout: 8000 });
    await screen.findByText('Sales this month', {}, { timeout: 8000 });
    await screen.findByText('Cash balance', {}, { timeout: 8000 });
    expect(screen.getByText('Cash by Account')).toBeTruthy();
  }, 15000);
});

// ---------------------------------------------------------------------------
// Exports — job polling, download, failure, abort
// ---------------------------------------------------------------------------

describe('I6 — exports', () => {
  it('poll reaches done and triggers a download', async () => {
    const { runExportAndDownload } = await import('../api/exports');
    let polls = 0;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    server.use(
      http.post(`${API}/exports`, () =>
        HttpResponse.json({ data: { jobId: 'job-1', status: 'queued' }, meta: {} }, { status: 202 })),
      http.get(`${API}/exports/job-1`, () => {
        polls += 1;
        return ok(
          polls === 1
            ? { status: 'running' }
            : { status: 'done', downloadUrl: 'https://files.example.com/x.xlsx', fileName: 'x.xlsx' },
        );
      }),
    );
    const result = await runExportAndDownload(
      { type: 'trial-balance', format: 'xlsx', params: { asOf: '2026-12-31' } },
      { baseDelayMs: 5, onPreparing: () => undefined },
    );
    expect('status' in result && result.status).toBe('done');
    expect(clickSpy).toHaveBeenCalled();
    clickSpy.mockRestore();
  });

  it('failed job surfaces the error and a retry request can succeed', async () => {
    const { pollExportJob, requestExport } = await import('../api/exports');
    let exportCalls = 0;
    server.use(
      http.post(`${API}/exports`, () => {
        exportCalls += 1;
        return HttpResponse.json(
          { data: exportCalls === 1 ? { jobId: 'job-fail' } : { downloadUrl: 'https://x/y.xlsx', fileName: 'y.xlsx' }, meta: {} },
          { status: exportCalls === 1 ? 202 : 200 },
        );
      }),
      http.get(`${API}/exports/job-fail`, () => ok({ status: 'failed', error: 'Render exploded' })),
    );
    const first = await requestExport({ type: 'vat', format: 'xlsx', params: {} });
    expect(first.jobId).toBe('job-fail');
    await expect(pollExportJob('job-fail', { baseDelayMs: 5 })).rejects.toThrow('Render exploded');
    const second = await requestExport({ type: 'vat', format: 'xlsx', params: {} });
    expect(second.downloadUrl).toBe('https://x/y.xlsx');
    expect(exportCalls).toBe(2);
  });

  it('aborting stops polling — no leaked timers or extra requests', async () => {
    const { pollExportJob } = await import('../api/exports');
    let polls = 0;
    server.use(
      http.get(`${API}/exports/job-abort`, () => {
        polls += 1;
        return ok({ status: 'running' });
      }),
    );
    const controller = new AbortController();
    const promise = pollExportJob('job-abort', { signal: controller.signal, baseDelayMs: 20 });
    const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 60));
    const pollsBefore = polls;
    expect(pollsBefore).toBeGreaterThanOrEqual(1);
    controller.abort();
    await assertion;
    await new Promise((r) => setTimeout(r, 120));
    expect(polls).toBe(pollsBefore); // no further requests after abort
  });
});

// ---------------------------------------------------------------------------
// Audit log — diff drawer + backups stale
// ---------------------------------------------------------------------------

describe('I6 — audit & backups', () => {
  it('activity log maps API entries and the diff shows old and new values', async () => {
    const { ActivityLogPage } = await import('../features/audit/ActivityLogPage');
    server.use(
      http.get(`${API}/audit`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('limit')).toBe('100');
        return ok([
          {
            id: 'log-1',
            companyId: 'comp-1',
            userId: 'u1',
            userName: 'Amina Mwakyusa',
            userEmail: 'amina@example.com',
            action: 'update',
            entityType: 'invoices',
            entityId: 'inv-1',
            recordLabel: 'INV-2026-0042',
            oldValues: { dueDate: '2026-01-01', status: 'draft' },
            newValues: { dueDate: '2026-02-15', status: 'posted' },
            changes: [
              { field: 'dueDate', before: '2026-01-01', after: '2026-02-15' },
              { field: 'status', before: 'draft', after: 'posted' },
            ],
            ip: null,
            userAgent: null,
            requestId: 'req-1',
            createdAt: '2026-01-10T09:00:00Z',
          },
        ]);
      }),
      http.get(`${API}/audit/history/invoices/inv-1`, () =>
        ok({
          entityType: 'invoices',
          entityId: 'inv-1',
          entries: [
            {
              id: 'log-1', companyId: 'comp-1', userId: 'u1', userName: 'Amina', userEmail: null,
              action: 'update', entityType: 'invoices', entityId: 'inv-1', recordLabel: 'INV-2026-0042',
              oldValues: {}, newValues: {}, changes: [], ip: null, userAgent: null, requestId: null,
              createdAt: '2026-01-10T09:00:00Z',
            },
          ],
        })),
    );
    wrap(
      <Routes>
        <Route path="/audit" element={<ActivityLogPage />} />
      </Routes>,
      '/audit',
    );
    await screen.findByText('INV-2026-0042', {}, { timeout: 8000 });
    fireEvent.click(screen.getByText('Diff'));
    await screen.findByText('dueDate', {}, { timeout: 8000 });
    expect(screen.getByText('2026-01-01')).toBeTruthy();
    expect(screen.getByText('2026-02-15')).toBeTruthy();
    expect(screen.getByText('draft')).toBeTruthy();
    expect(screen.getByText('posted')).toBeTruthy();
  }, 15000);

  it('stale backup shows the red warning', async () => {
    const { BackupsPage } = await import('../features/audit/BackupsPage');
    server.use(
      http.get(`${API}/backups`, () =>
        HttpResponse.json(
          {
            data: [
              {
                id: 'bkp-1', companyId: 'comp-1', kind: 'scheduled', status: 'success',
                fileKey: 'backups/comp-1/bkp-1.json', sizeBytes: '150000000', sizeMb: '143.1',
                checksum: 'sha256:abc', notes: null, error: null,
                startedAt: '2026-01-01T02:00:00Z', finishedAt: '2026-01-01T02:00:20Z', durationSec: 20,
              },
            ],
            meta: { nextCursor: null, lastSuccessAt: '2026-01-01T02:00:20Z', stale: true, staleAfterHours: 26 },
          },
          { status: 200 },
        )),
    );
    wrap(
      <Routes>
        <Route path="/backups" element={<BackupsPage />} />
      </Routes>,
      '/backups',
    );
    await screen.findByText('Backup is stale', {}, { timeout: 8000 });
    expect(screen.getByText(/older than 26 hours/)).toBeTruthy();
  }, 15000);
});
