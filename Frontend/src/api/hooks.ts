import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getActiveCompanyId } from './client';
import { listContacts, getContact, createContact, updateContact, deactivateContact, type ListContactsParams } from './contacts';
import { listProjects, getProject, getProjectSummary, createProject, updateProject, upsertProjectSite, type ProjectSummary } from './projects';
import { listAccounts, saveAccount, deleteAccount } from './accounting';
import { listTaxRates, saveTaxRate } from './settings';
import { getActiveCompany, updateCompanySettings, uploadCompanyImage, type CompanyImageKind } from './companies';
import type { Project, Site } from './types';
import type { ContactPatch } from './contacts';

function useCompanyId(): string {
  return getActiveCompanyId();
}

// ---------- contacts ----------
export function useContacts(params: Omit<ListContactsParams, 'companyId' | 'cursor' | 'limit'> & { limit?: number }) {
  const companyId = useCompanyId();
  return useInfiniteQuery({
    queryKey: [companyId, 'contacts', { type: params.type, search: params.search, limit: params.limit }],
    queryFn: ({ pageParam }) =>
      listContacts({ ...params, companyId, cursor: pageParam, limit: params.limit ?? 20 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.meta?.nextCursor ?? null,
  });
}

export function useContact(id: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'contacts', 'detail', id],
    queryFn: () => getContact(id),
    enabled: Boolean(id),
  });
}

export function useContactMutations() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [companyId, 'contacts'] });
  return {
    create: useMutation({
      mutationFn: (input: Parameters<typeof createContact>[1]) => createContact(companyId, input),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: ContactPatch }) => updateContact(id, patch),
      onSuccess: invalidate,
    }),
    deactivate: useMutation({
      mutationFn: (id: string) => deactivateContact(id),
      onSuccess: invalidate,
    }),
  };
}

// ---------- projects ----------
export function useProjects(params: { status?: string; search?: string } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'projects', { status: params.status, search: params.search }],
    queryFn: () => listProjects(companyId, params.search, params.status),
  });
}

export function useProject(id: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'projects', 'detail', id],
    queryFn: () => getProject(id),
    enabled: Boolean(id),
  });
}

export function useProjectSummary(id: string) {
  const companyId = useCompanyId();
  return useQuery<ProjectSummary>({
    queryKey: [companyId, 'projects', 'summary', id],
    queryFn: () => getProjectSummary(id),
    enabled: Boolean(id),
  });
}

export function useProjectMutations() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [companyId, 'projects'] });
  return {
    create: useMutation({
      mutationFn: (input: Parameters<typeof createProject>[1]) => createProject(companyId, input),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: Partial<Project> }) => updateProject(id, patch),
      onSuccess: invalidate,
    }),
    upsertSite: useMutation({
      mutationFn: ({ projectId, site }: { projectId: string; site: Omit<Site, 'id' | 'projectId'> & { id?: string } }) =>
        upsertProjectSite(projectId, site),
      onSuccess: invalidate,
    }),
  };
}

// ---------- chart of accounts ----------
export function useAccounts(params: { search?: string; active?: boolean } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'accounts', { search: params.search, active: params.active }],
    queryFn: () => listAccounts(companyId, params),
  });
}

export function useAccountMutations() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [companyId, 'accounts'] });
  return {
    save: useMutation({
      mutationFn: (payload: Parameters<typeof saveAccount>[1]) => saveAccount(companyId, payload),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteAccount(id),
      onSuccess: invalidate,
    }),
  };
}

// ---------- tax rates ----------
export function useTaxRates() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'tax-rates'],
    queryFn: () => listTaxRates(),
  });
}

export function useTaxRateMutations() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [companyId, 'tax-rates'] });
  return {
    save: useMutation({
      mutationFn: (payload: Parameters<typeof saveTaxRate>[0]) => saveTaxRate(payload),
      onSuccess: invalidate,
    }),
  };
}

// ---------- company & settings ----------
export function useCompany() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [companyId, 'company'],
    queryFn: () => getActiveCompany(companyId),
  });
}

export function useCompanyMutations() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  return {
    updateSettings: useMutation({
      mutationFn: (patch: Parameters<typeof updateCompanySettings>[1]) => updateCompanySettings(companyId, patch),
      onSuccess: () => qc.invalidateQueries({ queryKey: [companyId, 'company'] }),
    }),
    uploadImage: useMutation({
      mutationFn: ({ kind, file, onProgress }: { kind: CompanyImageKind; file: File; onProgress?: (pct: number) => void }) =>
        uploadCompanyImage(companyId, kind, file, onProgress),
      onSuccess: () => qc.invalidateQueries({ queryKey: [companyId, 'company'] }),
    }),
  };
}
