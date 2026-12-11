// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http } from 'msw';
import { API, authPayload, err, mockServer, ok } from '../test/msw';
import { AuthContext, AuthProvider, type AuthUser } from './AuthContext';
import type { Membership } from './AuthContext';
import { RequirePermission } from './RequirePermission';
import { LoginPage } from '../features/auth/LoginPage';
import { AppShell } from '../components/AppShell';
import { ToastProvider } from '../components/Toast';
import { clearSession } from './session';

const server = mockServer([]);

beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  cleanup();
  clearSession();
  sessionStorage.clear();
  localStorage.clear();
});
afterAll(() => server.close());

function qc() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const fakeAuth = (overrides: Partial<Parameters<typeof AuthContext.Provider>[0]['value']> = {}) => ({
  isAuthenticated: true,
  isLoading: false,
  user: { id: 'u1', name: 'Test User', email: 't@e.com', role: 'viewer' } as AuthUser,
  companies: [{ id: 'comp-1', name: 'Co', role: 'viewer' } as Membership],
  companyId: 'comp-1',
  setCompanyId: () => undefined,
  refreshMemberships: async () => undefined,
  setRole: () => undefined,
  devRole: null,
  isMockMode: false,
  signIn: async () => undefined,
  signOut: async () => undefined,
  changePassword: async () => undefined,
  sessionMessage: null,
  clearSessionMessage: () => undefined,
  can: () => false,
  ...overrides,
});

describe('RequirePermission / 403 page', () => {
  it('shows the 403 page when the role lacks the permission', () => {
    render(
      <AuthContext.Provider value={fakeAuth()}>
        <MemoryRouter initialEntries={['/payroll/runs']}>
          <RequirePermission permission="manage_payroll">
            <div>payroll-secret</div>
          </RequirePermission>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.getByText('Access restricted')).toBeTruthy();
    expect(screen.queryByText('payroll-secret')).toBeNull();
    expect(screen.getByRole('button', { name: /go back/i })).toBeTruthy();
  });

  it('renders children when the role has the permission', () => {
    render(
      <AuthContext.Provider value={fakeAuth({ can: () => true })}>
        <MemoryRouter>
          <RequirePermission permission="manage_payroll">
            <div>payroll-secret</div>
          </RequirePermission>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.getByText('payroll-secret')).toBeTruthy();
  });

  it('redirects to /select-company when no company is selected', () => {
    render(
      <AuthContext.Provider value={fakeAuth({ companyId: null })}>
        <MemoryRouter initialEntries={['/payroll/runs']}>
          <Routes>
            <Route path="/payroll/runs" element={<RequirePermission permission="view_data"><div>x</div></RequirePermission>} />
            <Route path="/select-company" element={<div>select-company-page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.getByText('select-company-page')).toBeTruthy();
  });
});

describe('LoginPage (real auth)', () => {
  function renderLogin() {
    return render(
      <QueryClientProvider client={qc()}>
        <AuthProvider>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
  }

  it('shows an error message on failed login', async () => {
    server.use(http.post(`${API}/auth/login`, () => err(401, 'UNAUTHENTICATED', 'Invalid email or password.', 'req-li-1')));
    renderLogin();
    fireEvent.change(screen.getByLabelText(/work email/i), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(screen.getByText(/Invalid email or password/)).toBeTruthy());
    expect(screen.getByText(/locked after repeated failures/)).toBeTruthy();
  });

  it('stores tokens and companies on successful login', async () => {
    server.use(http.post(`${API}/auth/login`, () => ok(authPayload())));
    renderLogin();
    fireEvent.change(screen.getByLabelText(/work email/i), { target: { value: 'amina@example.com' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(sessionStorage.getItem('tas_refresh_token')).toBe('rt-test-1'));
  });
});

describe('AppShell dev role switcher', () => {
  function renderShell(isMockMode: boolean) {
    return render(
      <QueryClientProvider client={qc()}>
        <AuthContext.Provider value={fakeAuth({ isMockMode, user: { id: 'u', name: 'Test User', email: 't@e.com', role: 'owner' } })}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/']}>
              <Routes>
                <Route path="/" element={<AppShell />}>
                  <Route index element={<div>dash</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
  }

  it('hides the dev role switcher when not in mock mode', async () => {
    renderShell(false);
    fireEvent.click(screen.getByText('Test User'));
    await waitFor(() => expect(screen.queryByText('Dev Role Switcher')).toBeNull());
  });

  it('shows the dev role switcher in mock mode', async () => {
    renderShell(true);
    fireEvent.click(screen.getByText('Test User'));
    await waitFor(() => expect(screen.getByText('Dev Role Switcher')).toBeTruthy());
  });
});
