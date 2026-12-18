import { apiRequest } from './client';
import {
  projectViewToProject,
  siteViewToSite,
  type BackendProjectSummary,
  type BackendProjectView,
  type BackendSiteView,
} from './mappers';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { Project, Site } from './types';

export interface ListProjectsParams {
  status?: string;
  search?: string;
  cursor?: string | null;
  limit?: number;
}

async function fetchProjectPage(params: ListProjectsParams) {
  const cursor = params.cursor;
  return apiRequest<Project[], ListProjectsParams>({
    method: 'GET',
    url:
      `/api/v1/projects?limit=${params.limit ?? 50}` +
      (params.status && params.status !== 'all' ? `&status=${params.status}` : '') +
      (params.search?.trim() ? `&q=${encodeURIComponent(params.search.trim())}` : '') +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
    mapResponse: (data) => (data as BackendProjectView[]).map((v) => projectViewToProject(v)),
    mockHandler: async () => {
      await mockDelay();
      let list = [...mockDb.projects];
      if (params.status && params.status !== 'all') {
        list = list.filter((p) => p.status === params.status);
      }
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        list = list.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q));
      }
      return { data: list, meta: { nextCursor: null } };
    },
  });
}

/** Returns all matching projects (follows keyset pages on the real API). */
export async function listProjects(_companyId: string, search?: string, status?: string): Promise<Project[]> {
  const all: Project[] = [];
  let cursor: string | null = null;
  do {
    const res = await fetchProjectPage({ search, status, cursor, limit: 50 });
    all.push(...res.data);
    cursor = res.meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

async function fetchSites(projectId: string): Promise<Site[]> {
  const res = await apiRequest<Site[], { projectId: string }>({
    method: 'GET',
    url: `/api/v1/projects/${projectId}/sites`,
    mapResponse: (data) => (data as BackendSiteView[]).map(siteViewToSite),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const project = mockDb.projects.find((p) => p.id === projectId);
      if (!project) throwNotFound('Project', projectId, requestId);
      return { data: project.sites };
    },
  });
  return res.data;
}

/** Sites belong to a single project — list endpoints don't embed them. */
export async function listProjectSites(projectId: string): Promise<Site[]> {
  return fetchSites(projectId);
}

export async function getProject(id: string): Promise<Project> {
  const res = await apiRequest<Project>({
    method: 'GET',
    url: `/api/v1/projects/${id}`,
    mapResponse: (data) => projectViewToProject(data as BackendProjectView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.projects.find((p) => p.id === id);
      if (!found) throwNotFound('Project', id, requestId);
      return { data: { ...found, sites: [...found.sites] } };
    },
  });
  const sites = await fetchSites(id);
  return { ...res.data, sites };
}

export interface ProjectSummary {
  projectId: string;
  income: string;
  expenses: string;
  profit: string;
  budgetAmount: string | null;
  budgetUsedPct: number | null;
}

export async function getProjectSummary(projectId: string): Promise<ProjectSummary> {
  const res = await apiRequest<ProjectSummary>({
    method: 'GET',
    url: `/api/v1/projects/${projectId}/summary`,
    mapResponse: (data) => data as BackendProjectSummary,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const project = mockDb.projects.find((p) => p.id === projectId);
      if (!project) throwNotFound('Project', projectId, requestId);
      return {
        data: {
          projectId,
          income: project.income,
          expenses: project.expenses,
          profit: (Number(project.income) - Number(project.expenses)).toFixed(2),
          budgetAmount: project.budget,
          budgetUsedPct: project.budget ? Math.round((Number(project.expenses) / Number(project.budget)) * 100) : null,
        },
      };
    },
  });
  return res.data;
}

type ProjectInput = Omit<Project, 'id' | 'companyId' | 'income' | 'expenses' | 'sites'>;

function projectToBackendBody(input: ProjectInput): Record<string, unknown> {
  return {
    code: input.code,
    name: input.name,
    clientId: input.clientId || null,
    status: input.status === 'planning' ? 'active' : input.status,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    budgetAmount: input.budget || null,
    notes: null,
  };
}

export async function createProject(
  companyId: string,
  input: ProjectInput
): Promise<Project> {
  const res = await apiRequest<Project, ProjectInput>({
    method: 'POST',
    url: '/api/v1/projects',
    body: input,
    mapRequest: (b) => projectToBackendBody(b),
    mapResponse: (data) => projectViewToProject(data as BackendProjectView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'create_document', requestId);
      const created: Project = {
        ...input,
        id: `prj-${Date.now()}`,
        companyId,
        income: '0.00',
        expenses: '0.00',
        sites: [],
      };
      mockDb.projects.unshift(created);
      appendAuditLog({
        companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Project',
        recordId: created.id,
        recordLabel: created.name,
        action: 'create',
        summary: `Created construction project ${created.name}`,
        changes: [{ field: 'budget', before: '—', after: created.budget }],
      });
      return { data: created };
    },
  });
  return res.data;
}

export async function updateProject(id: string, patch: Partial<ProjectInput>): Promise<Project> {
  const res = await apiRequest<Project, Partial<ProjectInput>>({
    method: 'PATCH',
    url: `/api/v1/projects/${id}`,
    body: patch,
    mapRequest: () => {
      const p = patch as unknown as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      if (p.code !== undefined) out.code = p.code;
      if (p.name !== undefined) out.name = p.name;
      if (p.clientId !== undefined) out.clientId = p.clientId || null;
      if (p.status !== undefined) out.status = p.status === 'planning' ? 'active' : p.status;
      if (p.startDate !== undefined) out.startDate = p.startDate || null;
      if (p.endDate !== undefined) out.endDate = p.endDate || null;
      if (p.budget !== undefined) out.budgetAmount = p.budget || null;
      return out;
    },
    mapResponse: (data) => projectViewToProject(data as BackendProjectView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.projects.findIndex((p) => p.id === id);
      if (idx < 0) throwNotFound('Project', id, requestId);
      mockDb.projects[idx] = { ...mockDb.projects[idx], ...patch };
      return { data: mockDb.projects[idx] };
    },
  });
  return res.data;
}

export async function upsertProjectSite(projectId: string, site: Omit<Site, 'id' | 'projectId'> & { id?: string }): Promise<Project> {
  await apiRequest<unknown>({
    method: site.id ? 'PATCH' : 'POST',
    url: site.id ? `/api/v1/sites/${site.id}` : `/api/v1/projects/${projectId}/sites`,
    body: { name: site.name, location: site.location || null },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const project = mockDb.projects.find((p) => p.id === projectId);
      if (!project) throwNotFound('Project', projectId, requestId);
      if (site.id) {
        const idx = project.sites.findIndex((s) => s.id === site.id);
        if (idx >= 0) {
          project.sites[idx] = { ...project.sites[idx], ...site, id: site.id, projectId };
        }
      } else {
        project.sites.push({
          id: `site-${Date.now()}`,
          projectId,
          name: site.name,
          location: site.location,
          supervisor: site.supervisor,
          status: site.status,
        });
      }
      return { data: project };
    },
  });
  return getProject(projectId);
}
