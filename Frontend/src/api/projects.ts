import { apiRequest } from './client';
import { assertPermission, mockDelay, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { Project, Site } from './types';

export async function listProjects(companyId: string, search?: string): Promise<Project[]> {
  const res = await apiRequest<Project[]>({
    method: 'GET',
    url: `/api/v1/projects?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.projects.filter((p) => p.companyId === companyId);
      if (search?.trim()) {
        const q = search.trim().toLowerCase();
        list = list.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q));
      }
      return { data: list };
    },
  });
  return res.data;
}

export async function getProject(id: string): Promise<Project> {
  const res = await apiRequest<Project>({
    method: 'GET',
    url: `/api/v1/projects/${id}`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.projects.find((p) => p.id === id);
      if (!found) throwNotFound('Project', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function createProject(
  companyId: string,
  input: Omit<Project, 'id' | 'companyId' | 'income' | 'expenses' | 'sites'>
): Promise<Project> {
  const res = await apiRequest<Project>({
    method: 'POST',
    url: '/api/v1/projects',
    body: input,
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

export async function upsertProjectSite(projectId: string, site: Omit<Site, 'id' | 'projectId'> & { id?: string }): Promise<Project> {
  const res = await apiRequest<Project>({
    method: 'PUT',
    url: `/api/v1/projects/${projectId}/sites`,
    body: site,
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
      return { data: { ...project } };
    },
  });
  return res.data;
}
