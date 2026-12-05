import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import type { UserRole } from '../api/types';
import { can, type Permission } from './permissions';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

interface AuthContextValue {
  isAuthenticated: boolean;
  user: AuthUser;
  companyId: string | null;
  setCompanyId: (id: string) => void;
  setRole: (role: UserRole) => void;
  signIn: (email: string) => void;
  signOut: () => void;
  can: (permission: Permission) => boolean;
}

const DEFAULT_USER: AuthUser = {
  id: 'usr-1',
  name: 'Amina Mwakyusa',
  email: 'amina@mlimaconstruction.co.tz',
  role: 'owner',
};

const AuthContext = createContext<AuthContextValue | null>(null);

const AUTH_KEY = 'tas_authenticated';
const COMPANY_KEY = 'tas_last_company_id';
const ROLE_KEY = 'tas_dev_role';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    const stored = localStorage.getItem(AUTH_KEY);
    return stored !== 'false';
  });

  const [companyId, setCompanyIdState] = useState<string | null>(() => {
    return localStorage.getItem(COMPANY_KEY) || 'comp-mlima';
  });

  const [role, setRoleState] = useState<UserRole>(() => {
    const saved = localStorage.getItem(ROLE_KEY) as UserRole | null;
    if (saved && ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'].includes(saved)) {
      return saved;
    }
    return 'owner';
  });

  const [email, setEmail] = useState<string>(DEFAULT_USER.email);

  const setCompanyId = useCallback((id: string) => {
    localStorage.setItem(COMPANY_KEY, id);
    setCompanyIdState(id);
  }, []);

  const setRole = useCallback((nextRole: UserRole) => {
    localStorage.setItem(ROLE_KEY, nextRole);
    setRoleState(nextRole);
  }, []);

  const signIn = useCallback((userEmail: string) => {
    localStorage.setItem(AUTH_KEY, 'true');
    setEmail(userEmail || DEFAULT_USER.email);
    setIsAuthenticated(true);
  }, []);

  const signOut = useCallback(() => {
    localStorage.setItem(AUTH_KEY, 'false');
    setIsAuthenticated(false);
  }, []);

  const user = useMemo<AuthUser>(
    () => ({
      ...DEFAULT_USER,
      email,
      role,
    }),
    [email, role]
  );

  const canCheck = useCallback((permission: Permission) => can(role, permission), [role]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated,
      user,
      companyId,
      setCompanyId,
      setRole,
      signIn,
      signOut,
      can: canCheck,
    }),
    [isAuthenticated, user, companyId, setCompanyId, setRole, signIn, signOut, canCheck]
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
