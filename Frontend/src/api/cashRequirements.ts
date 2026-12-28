import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import type { CashRequirement } from './types';

export async function listCashRequirements(params?: {
  status?: string;
  q?: string;
  year?: number;
  limit?: number;
}): Promise<CashRequirement[]> {
  const search = new URLSearchParams();
  if (params?.status) search.set('status', params.status);
  if (params?.q) search.set('q', params.q);
  if (params?.year) search.set('year', String(params.year));
  if (params?.limit) search.set('limit', String(params.limit));
  const qs = search.toString();
  const res = await apiRequest<CashRequirement[]>({
    method: 'GET',
    url: `/api/v1/cash-requirements${qs ? `?${qs}` : ''}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: [] };
    },
  });
  return res.data;
}

export async function approveCashRequirement(id: string): Promise<CashRequirement> {
  const res = await apiRequest<CashRequirement>({
    method: 'POST',
    url: `/api/v1/cash-requirements/${id}/approve`,
    mockHandler: async () => {
      await mockDelay();
      throw new Error('Approvals are not available in mock mode.');
    },
  });
  return res.data;
}

export async function rejectCashRequirement(id: string, reason?: string): Promise<CashRequirement> {
  const res = await apiRequest<CashRequirement>({
    method: 'POST',
    url: `/api/v1/cash-requirements/${id}/reject`,
    body: reason ? { reason } : {},
    mockHandler: async () => {
      await mockDelay();
      throw new Error('Rejections are not available in mock mode.');
    },
  });
  return res.data;
}

export async function convertCashRequirement(
  id: string,
): Promise<{ requirement: CashRequirement; voucherId: string; voucherNo: string }> {
  const res = await apiRequest<{ requirement: CashRequirement; voucherId: string; voucherNo: string }>({
    method: 'POST',
    url: `/api/v1/cash-requirements/${id}/convert`,
    mockHandler: async () => {
      await mockDelay();
      throw new Error('Conversion is not available in mock mode.');
    },
  });
  return res.data;
}
