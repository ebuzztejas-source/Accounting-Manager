import { apiRequest } from './client';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { Company } from './types';

export async function listCompanies(): Promise<Company[]> {
  const res = await apiRequest<Company[]>({
    method: 'GET',
    url: '/api/v1/companies',
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.companies };
    },
  });
  return res.data;
}

export async function getActiveCompany(companyId: string): Promise<Company> {
  const res = await apiRequest<Company>({
    method: 'GET',
    url: `/api/v1/companies/${companyId}`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.companies.find((c) => c.id === companyId);
      if (!found) throwNotFound('Company', companyId, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function updateCompanySettings(
  companyId: string,
  patch: Partial<Company>
): Promise<Company> {
  const res = await apiRequest<Company>({
    method: 'PUT',
    url: `/api/v1/companies/${companyId}`,
    body: patch,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      if (patch.periodLockDate !== undefined) {
        assertPermission(role, 'lock_period', requestId);
      } else {
        assertPermission(role, 'manage_settings', requestId);
      }
      const idx = mockDb.companies.findIndex((c) => c.id === companyId);
      if (idx < 0) throwNotFound('Company', companyId, requestId);
      const prev = mockDb.companies[idx];
      const updated: Company = {
        ...prev,
        ...patch,
        numbering: patch.numbering ? { ...prev.numbering, ...patch.numbering } : prev.numbering,
      };
      mockDb.companies[idx] = updated;
      if (patch.periodLockDate !== undefined && patch.periodLockDate !== prev.periodLockDate) {
        appendAuditLog({
          companyId,
          userId: 'usr-1',
          userName: 'Current User',
          recordType: 'Company',
          recordId: companyId,
          recordLabel: updated.name,
          action: 'lock_period',
          summary: `Updated period lock date to ${patch.periodLockDate ?? 'unlocked'}`,
          changes: [{ field: 'periodLockDate', before: prev.periodLockDate ?? 'None', after: patch.periodLockDate ?? 'None' }],
        });
      }
      return { data: updated };
    },
  });
  return res.data;
}
