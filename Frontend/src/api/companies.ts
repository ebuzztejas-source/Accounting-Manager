import { apiRequest, ApiClientError, generateRequestId, isModuleMocked } from './client';
import { API_BASE_URL, ensureFreshAccessToken } from './auth';
import { getAccessToken } from '../auth/session';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { Company, NumberingSettings } from './types';

interface BackendCompanyView {
  id: string;
  name: string;
  legalName: string | null;
  tin: string | null;
  vrn: string | null;
  address: string | null;
  city: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  logoKey: string | null;
  letterheadKey: string | null;
  baseCurrency: string;
  defaultVatRate: string;
  fiscalYearStartMonth: number;
  lockDate: string | null;
  requestToken?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  role?: string;
}

const DEFAULT_NUMBERING: NumberingSettings = {
  quotationPrefix: 'QUO-',
  quotationNext: 1,
  invoicePrefix: 'INV-',
  invoiceNext: 1,
  billPrefix: 'BILL-',
  billNext: 1,
  expensePrefix: 'EXP-',
  expenseNext: 1,
  voucherPrefix: 'VCH-',
  voucherNext: 1,
  journalPrefix: 'JE-',
  journalNext: 1,
  paymentPrefix: 'PAY-',
  paymentNext: 1,
  defaultPaymentTermsDays: 30,
  invoiceTermsText: '',
  quotationTermsText: '',
  requireReceiptAboveAmount: '0.00',
};

function companyViewToCompany(v: BackendCompanyView): Company {
  return {
    id: v.id,
    name: v.name,
    tin: v.tin ?? '',
    vrn: v.vrn ?? '',
    address: v.address ?? '',
    city: v.city ?? '',
    phone: v.phone ?? '',
    email: v.email ?? '',
    baseCurrency: v.baseCurrency,
    defaultVatRate: v.defaultVatRate,
    periodLockDate: v.lockDate ?? null,
    requestToken: v.requestToken ?? null,
    logoKey: v.logoKey ?? null,
    letterheadKey: v.letterheadKey ?? null,
    numbering: { ...DEFAULT_NUMBERING },
  };
}

export async function listCompanies(): Promise<Company[]> {
  const res = await apiRequest<Company[]>({
    method: 'GET',
    url: '/api/v1/companies',
    mapResponse: (data) => (data as BackendCompanyView[]).map(companyViewToCompany),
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
    mapResponse: (data) => companyViewToCompany(data as BackendCompanyView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.companies.find((c) => c.id === companyId);
      if (!found) throwNotFound('Company', companyId, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function createCompany(
  input: Partial<Company> & { name: string },
): Promise<Company> {
  const res = await apiRequest<Company>({
    method: 'POST',
    url: '/api/v1/companies',
    body: input,
    mapRequest: (b) => {
      const c = b as Partial<Company>;
      return {
        name: c.name,
        legalName: c.name,
        tin: c.tin || null,
        vrn: c.vrn || null,
        address: c.address || null,
        city: c.city || null,
        country: 'Tanzania',
        baseCurrency: c.baseCurrency || 'TZS',
      };
    },
    mapResponse: (data) => companyViewToCompany(data as BackendCompanyView),
    mockHandler: async () => {
      await mockDelay();
      const created: Company = {
        id: `comp-${Date.now()}`,
        name: input.name,
        tin: input.tin ?? '',
        vrn: input.vrn ?? '',
        address: input.address ?? '',
        city: input.city ?? '',
        phone: '',
        email: '',
        baseCurrency: input.baseCurrency ?? 'TZS',
        defaultVatRate: '18.00',
        periodLockDate: null,
        numbering: { ...DEFAULT_NUMBERING },
      };
      mockDb.companies.push(created);
      return { data: created };
    },
  });
  return res.data;
}

function numberingToSettingsBody(n: NumberingSettings): Record<string, unknown> {
  return {
    invoicePrefix: n.invoicePrefix,
    quotationPrefix: n.quotationPrefix,
    billPrefix: n.billPrefix,
    invoiceTerms: n.invoiceTermsText || null,
    requireReceiptAbove: n.requireReceiptAboveAmount || null,
  };
}

const COMPANY_FIELDS = [
  'name', 'tin', 'vrn', 'address', 'city', 'country', 'phone', 'email',
  'baseCurrency', 'defaultVatRate', 'fiscalYearStartMonth',
] as const;

export async function updateCompanySettings(
  companyId: string,
  patch: Partial<Company> & { lockReason?: string | null }
): Promise<Company> {
  const res = await apiRequest<Company, Partial<Company> & { lockReason?: string | null }>({
    method: 'PATCH',
    url: `/api/v1/companies/${companyId}`,
    body: patch,
    mapRequest: (p) => {
      const body: Record<string, unknown> = {};
      const src = p as unknown as Record<string, unknown>;
      for (const f of COMPANY_FIELDS) {
        if (src[f] !== undefined) body[f] = src[f];
      }
      return body;
    },
    mapResponse: (data) => companyViewToCompany(data as BackendCompanyView),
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

  const company = res.data;
  if (!isModuleMocked('companies')) {
    if (patch.periodLockDate !== undefined) {
      await apiRequest<unknown>({
        method: 'POST',
        url: `/api/v1/companies/${companyId}/lock-date`,
        body: {
          lockDate: patch.periodLockDate,
          reason: (patch as { lockReason?: string | null }).lockReason ?? null,
        },
      });
      company.periodLockDate = patch.periodLockDate;
    }
    if (patch.numbering) {
      await apiRequest<unknown>({
        method: 'PATCH',
        url: '/api/v1/settings',
        body: numberingToSettingsBody({ ...company.numbering, ...patch.numbering }),
      });
    }
  }
  return company;
}

export type CompanyImageKind = 'logo' | 'letterhead';

const IMAGE_RULES: Record<CompanyImageKind, { mimes: Set<string>; maxBytes: number; label: string }> = {
  logo: { mimes: new Set(['image/png', 'image/jpeg']), maxBytes: 2 * 1024 * 1024, label: 'Logo' },
  letterhead: {
    mimes: new Set(['image/png', 'image/jpeg', 'application/pdf']),
    maxBytes: 5 * 1024 * 1024,
    label: 'Letterhead',
  },
};

/** Validates size/type before sending; returns an error message or null. */
export function validateCompanyImage(kind: CompanyImageKind, file: File): string | null {
  const rules = IMAGE_RULES[kind];
  if (!rules.mimes.has(file.type)) {
    return `${rules.label} must be PNG or JPEG${kind === 'letterhead' ? ' or PDF' : ''}.`;
  }
  if (file.size > rules.maxBytes) {
    return `${rules.label} exceeds the ${rules.maxBytes / (1024 * 1024)} MB limit.`;
  }
  return null;
}

/**
 * Fetches a stored company image (logo/letterhead) as an object URL.
 * Returns null when no image is set or the fetch fails.
 */
export async function fetchCompanyImageObjectUrl(
  companyId: string,
  kind: CompanyImageKind,
): Promise<string | null> {
  if (isModuleMocked('companies')) return null;
  try {
    const headers: Record<string, string> = { 'X-Company-Id': companyId };
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    let res = await fetch(`${API_BASE_URL}/api/v1/companies/${companyId}/images/${kind}`, { headers });
    if (res.status === 401) {
      const fresh = await ensureFreshAccessToken();
      if (fresh) {
        headers.Authorization = `Bearer ${fresh}`;
        res = await fetch(`${API_BASE_URL}/api/v1/companies/${companyId}/images/${kind}`, { headers });
      }
    }
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/** Multipart upload with progress events (XHR — fetch cannot report upload progress). */
export function uploadCompanyImage(
  companyId: string,
  kind: CompanyImageKind,
  file: File,
  onProgress?: (pct: number) => void
): Promise<Company> {
  const invalid = validateCompanyImage(kind, file);
  if (invalid) {
    return Promise.reject(
      new ApiClientError(422, {
        code: 'VALIDATION_ERROR',
        message: invalid,
        requestId: generateRequestId(),
        layer: 'route/validation',
      })
    );
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const requestId = generateRequestId();
    xhr.open('POST', `${API_BASE_URL}/api/v1/companies/${companyId}/${kind}`);
    xhr.setRequestHeader('X-Company-Id', companyId);
    xhr.setRequestHeader('X-Request-Id', requestId);
    const token = getAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText) as { data?: BackendCompanyView; error?: { message?: string } };
        if (xhr.status >= 200 && xhr.status < 300 && json.data) {
          onProgress?.(100);
          resolve(companyViewToCompany(json.data));
        } else {
          reject(
            new ApiClientError(xhr.status, {
              code: 'UPLOAD_FAILED',
              message: json.error?.message ?? `Upload failed with status ${xhr.status}`,
              requestId,
              layer: 'server',
            })
          );
        }
      } catch {
        reject(new ApiClientError(xhr.status, {
          code: 'UPLOAD_FAILED',
          message: 'Upload failed',
          requestId,
          layer: 'network',
        }));
      }
    };
    xhr.onerror = () =>
      reject(
        new ApiClientError(0, { code: 'NETWORK_FAILURE', message: 'Network error during upload', requestId, layer: 'network' })
      );
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
