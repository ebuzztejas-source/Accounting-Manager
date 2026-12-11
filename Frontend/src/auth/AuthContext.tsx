import React, { createContext, useContext, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UserRole } from '../api/types';
import { can, type Permission } from './permissions';
import {
  AuthApiError,
  changePassword as apiChangePassword,
  fetchMeGet,
  login as apiLogin,
  logoutSession,
  refreshAuthSession,
  setSessionExpiredHandler,
} from '../api/auth';
import { clearSession, getAccessToken, getRefreshToken, hasSession, setSessionTokens } from './session';
import { USE_MOCK } from '../api/client';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface Membership {
  id: string;
  name: string;
  role: UserRole;
}

interface AuthContextValue {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: AuthUser;
  companies: Membership[];
  companyId: string | null;
  setCompanyId: (id: string) => void;
  /** Re-fetch /auth/me so memberships (and roles) reflect server state — e.g. after creating a company. */
  refreshMemberships: () => Promise<void>;
  /** Dev-only role override; ignored when the real backend is in use. */
  setRole: (role: UserRole) => void;
  devRole: UserRole | null;
  isMockMode: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  sessionMessage: string | null;
  clearSessionMessage: () => void;
  can: (permission: Permission) => boolean;
}

const DEFAULT_USER: AuthUser = {
  id: 'usr-1',
  name: 'Amina Mwakyusa',
  email: 'amina@mlimaconstruction.co.tz',
  role: 'owner',
};

export const AuthContext = createContext<AuthContextValue | null>(null);

const COMPANY_KEY = 'tas_last_company_id';
const ROLE_KEY = 'tas_dev_role';
const USER_KEY = 'tas_user_cache';

const VALID_ROLES: UserRole[] = ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'];

function isUserRole(role: string): role is UserRole {
  return (VALID_ROLES as string[]).includes(role);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() =>
    USE_MOCK ? localStorage.getItem('tas_authenticated') !== 'false' : hasSession(),
  );
  const [isLoading, setIsLoading] = useState<boolean>(() => !USE_MOCK && hasSession());
  const [companies, setCompanies] = useState<Membership[]>([]);
  const [companyId, setCompanyIdState] = useState<string | null>(() =>
    localStorage.getItem(COMPANY_KEY) || (USE_MOCK ? 'comp-mlima' : null),
  );
  const [devRole, setDevRoleState] = useState<UserRole | null>(() => {
    const saved = localStorage.getItem(ROLE_KEY) as UserRole | null;
    return saved && VALID_ROLES.includes(saved) ? saved : null;
  });
  const [user, setUser] = useState<AuthUser>(() => {
    if (USE_MOCK) {
      return { ...DEFAULT_USER, role: devRole ?? 'owner' };
    }
    try {
      const cached = localStorage.getItem(USER_KEY);
      if (cached) return JSON.parse(cached) as AuthUser;
    } catch {
      // ignore corrupt cache
    }
    return { id: '', name: '', email: '', role: 'viewer' };
  });
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);
  const refreshAttempted = useRef(false);

  // Role for the ACTIVE company: dev override in mock mode, membership role in real mode.
  const activeRole: UserRole = useMemo(() => {
    if (USE_MOCK) return devRole ?? 'owner';
    const membership = companies.find((c) => c.id === companyId);
    return membership && isUserRole(membership.role) ? membership.role : 'viewer';
  }, [USE_MOCK, devRole, companies, companyId]);

  const effectiveUser = useMemo<AuthUser>(
    () => ({ ...user, role: activeRole }),
    [user, activeRole],
  );

  const applyAuthPayload = useCallback(
    (payload: {
      user: { id: string; email: string; fullName: string };
      companies: { id: string; name: string; role: string }[];
    }) => {
      const memberships = payload.companies
        .filter((c) => isUserRole(c.role))
        .map((c) => ({ id: c.id, name: c.name, role: c.role as UserRole }));
      setCompanies(memberships);
      const nextUser: AuthUser = {
        id: payload.user.id,
        name: payload.user.fullName,
        email: payload.user.email,
        role: 'viewer',
      };
      setUser(nextUser);
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
      } catch {
        // ignore
      }
      const savedCompany = localStorage.getItem(COMPANY_KEY);
      const valid = memberships.some((m) => m.id === savedCompany);
      const first = memberships[0]?.id ?? null;
      const chosen = valid ? savedCompany : first;
      if (chosen !== companyId) {
        setCompanyIdState(chosen);
        if (chosen) localStorage.setItem(COMPANY_KEY, chosen);
      }
      setIsAuthenticated(true);
      setSessionMessage(null);
    },
    [companyId],
  );

  // Bootstrap: with a stored refresh token, silently restore the session once.
  useEffect(() => {
    if (USE_MOCK || refreshAttempted.current) return;
    refreshAttempted.current = true;
    const refreshToken = getRefreshToken();
    if (!refreshToken) {
      setIsLoading(false);
      return;
    }
    // Prefer /auth/me with the persisted access token: it does not rotate the
    // refresh token, so a reload can never strand a rotated token. Only fall
    // back to the single-flight refresh when the access token is missing or
    // expired — parallel refreshes would revoke each other.
    const storedAccess = getAccessToken();
    const restore = storedAccess
      ? fetchMeGet(storedAccess)
          .then((me) => ({ user: me.user, companies: me.companies }))
          .catch((err: unknown) => {
            if (err instanceof AuthApiError && err.status === 401) return refreshAuthSession();
            throw err;
          })
      : refreshAuthSession();
    restore
      .then((res) => {
        if (res) {
          applyAuthPayload(res);
        } else {
          clearSession();
          setIsAuthenticated(false);
        }
      })
      .catch(() => {
        clearSession();
        setIsAuthenticated(false);
      })
      .finally(() => setIsLoading(false));
  }, [applyAuthPayload]);

  // Single-flight refresh failure → session expired.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setIsAuthenticated(false);
      setSessionMessage('Your session expired. Please sign in again.');
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  const setCompanyId = useCallback(
    (id: string) => {
      localStorage.setItem(COMPANY_KEY, id);
      setCompanyIdState(id);
      // Company switch must not leak cached data from the previous tenant.
      void queryClient.clear();
    },
    [queryClient],
  );

  const refreshMemberships = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    const me = await fetchMeGet(token);
    applyAuthPayload(me);
  }, [applyAuthPayload]);

  const setRole = useCallback((nextRole: UserRole) => {
    if (USE_MOCK) {
      localStorage.setItem(ROLE_KEY, nextRole);
      setDevRoleState(nextRole);
    }
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await apiLogin(email, password);
      setSessionTokens(res.accessToken, res.refreshToken);
      applyAuthPayload(res);
      if (USE_MOCK) localStorage.setItem('tas_authenticated', 'true');
    },
    [applyAuthPayload],
  );

  const signOut = useCallback(async () => {
    const refreshToken = getRefreshToken();
    if (refreshToken) await logoutSession(refreshToken);
    clearSession();
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(COMPANY_KEY);
    localStorage.removeItem(ROLE_KEY);
    if (USE_MOCK) localStorage.setItem('tas_authenticated', 'false');
    setCompanies([]);
    setIsAuthenticated(false);
    setCompanyIdState(null);
    setDevRoleState(null);
    setUser({ id: '', name: '', email: '', role: 'viewer' });
    void queryClient.clear();
  }, [queryClient]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const token = getAccessToken();
      if (!token) throw new Error('Not authenticated');
      await apiChangePassword(currentPassword, newPassword, token);
    },
    [],
  );

  const clearSessionMessage = useCallback(() => setSessionMessage(null), []);

  // Re-validate membership occasionally via /auth/me when a company is selected.
  useEffect(() => {
    if (!isAuthenticated || USE_MOCK || !companyId || companies.length > 0) return;
    let cancelled = false;
    const token = getAccessToken();
    if (token) {
      fetchMeGet(token)
        .then((me) => {
          if (!cancelled) applyAuthPayload(me);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, companyId, companies.length, applyAuthPayload]);

  const canCheck = useCallback(
    (permission: Permission) => can(activeRole, permission),
    [activeRole],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated,
      isLoading,
      user: effectiveUser,
      companies,
      companyId,
      setCompanyId,
      refreshMemberships,
      setRole,
      devRole,
      isMockMode: USE_MOCK,
      signIn,
      signOut,
      changePassword,
      sessionMessage,
      clearSessionMessage,
      can: canCheck,
    }),
    [
      isAuthenticated,
      isLoading,
      effectiveUser,
      companies,
      companyId,
      setCompanyId,
      refreshMemberships,
      setRole,
      devRole,
      signIn,
      signOut,
      changePassword,
      sessionMessage,
      clearSessionMessage,
      canCheck,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
