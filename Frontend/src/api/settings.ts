import { apiRequest } from './client';
import { taxRateViewToTaxRate, type BackendTaxRateView } from './mappers';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { mockDb } from './mock/store';
import type { TaxRate, UserProfile, UserRole } from './types';

export async function listUsers(): Promise<UserProfile[]> {
  const res = await apiRequest<UserProfile[]>({
    method: 'GET',
    url: '/api/v1/users',
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.users };
    },
  });
  return res.data;
}

export async function inviteUser(name: string, email: string, role: UserRole, password: string): Promise<UserProfile> {
  const res = await apiRequest<UserProfile>({
    method: 'POST',
    url: '/api/v1/users',
    body: { fullName: name, email, role, password },
    mockHandler: async ({ role: actorRole, requestId }) => {
      await mockDelay();
      assertPermission(actorRole, 'manage_users', requestId);
      const created: UserProfile = {
        id: `usr-${Date.now()}`,
        name,
        email,
        role,
        active: true,
        lastLogin: new Date().toISOString(),
      };
      mockDb.users.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function updateUser(id: string, patch: Partial<Pick<UserProfile, 'role' | 'active'>>): Promise<UserProfile> {
  const { active, ...rest } = patch;
  const res = await apiRequest<UserProfile>({
    method: 'PATCH',
    url: `/api/v1/users/${id}`,
    body: { ...rest, ...(active !== undefined ? { isActive: active } : {}) },
    mockHandler: async ({ role: actorRole, requestId }) => {
      await mockDelay();
      assertPermission(actorRole, 'manage_users', requestId);
      const found = mockDb.users.find((u) => u.id === id);
      if (!found) throwNotFound('User', id, requestId);
      Object.assign(found, patch);
      return { data: { ...found } };
    },
  });
  return res.data;
}

export async function listTaxRates(): Promise<TaxRate[]> {
  const res = await apiRequest<TaxRate[]>({
    method: 'GET',
    url: '/api/v1/tax-rates',
    mapResponse: (data) => (data as BackendTaxRateView[]).map(taxRateViewToTaxRate),
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.taxRates };
    },
  });
  return res.data;
}

export async function saveTaxRate(payload: Omit<TaxRate, 'id'> & { id?: string }): Promise<TaxRate> {
  const res = await apiRequest<TaxRate, Omit<TaxRate, 'id'> & { id?: string }>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/tax-rates/${payload.id}` : '/api/v1/tax-rates',
    body: payload,
    mapRequest: (b) => ({ name: b.name, rate: b.rate, isDefault: b.isDefault }),
    mapResponse: (data) => taxRateViewToTaxRate(data as BackendTaxRateView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_settings', requestId);
      if (payload.id) {
        const idx = mockDb.taxRates.findIndex((t) => t.id === payload.id);
        if (idx < 0) throwNotFound('TaxRate', payload.id, requestId);
        mockDb.taxRates[idx] = { ...mockDb.taxRates[idx], ...payload };
        return { data: mockDb.taxRates[idx] };
      }
      const created: TaxRate = { ...payload, id: `tax-${Date.now()}` };
      mockDb.taxRates.push(created);
      return { data: created };
    },
  });
  return res.data;
}
