import { apiRequest } from './client';
import type { CashRequirement } from './types';

export interface PublicRequestContext {
  companyName: string;
  projects: { id: string; name: string }[];
  sites: { id: string; name: string; projectId: string }[];
}

export interface PublicRequirementInput {
  amount: number;
  purpose: string;
  requesterName?: string;
  projectId?: string;
  siteId?: string;
}

export function getRequestContext(token: string): Promise<PublicRequestContext> {
  return apiRequest<PublicRequestContext>({
    method: 'GET',
    url: `/api/v1/public/request-context?t=${encodeURIComponent(token)}`,
  }).then((res) => res.data);
}

export function submitPublicRequirement(
  token: string,
  input: PublicRequirementInput,
): Promise<CashRequirement> {
  return apiRequest<CashRequirement>({
    method: 'POST',
    url: `/api/v1/public/cash-requirements?t=${encodeURIComponent(token)}`,
    body: input,
  }).then((res) => res.data);
}
