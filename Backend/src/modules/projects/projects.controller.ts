import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createProject,
  createSite,
  getProject,
  listProjects,
  listProjectSites,
  parseProjectQuery,
  patchProject,
  patchSite,
  projectSummary,
} from './projects.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function metadata(req: Request): RequestMetadata & { actorUserId: string } {
  const actorUserId = req.auth?.userId;
  if (!actorUserId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const listProjectsController = asyncHandler(async (req, res) => {
  const { filters, limit } = parseProjectQuery(req.query as Record<string, unknown>);
  const result = await listProjects(companyId(req), filters, limit, req.query.cursor);
  res.json({ data: result.projects, meta: { nextCursor: result.nextCursor } });
});

export const createProjectController = asyncHandler(async (req, res) => {
  const project = await createProject(companyId(req), requestBody(req), metadata(req));
  res.status(201).json({ data: project, meta: {} });
});

export const getProjectController = asyncHandler(async (req, res) => {
  const project = await getProject(companyId(req), req.params.id ?? '');
  res.json({ data: project, meta: {} });
});

export const patchProjectController = asyncHandler(async (req, res) => {
  const project = await patchProject(
    companyId(req),
    req.params.id ?? '',
    requestBody(req),
    metadata(req),
  );
  res.json({ data: project, meta: {} });
});

export const projectSummaryController = asyncHandler(async (req, res) => {
  const summary = await projectSummary(companyId(req), req.params.id ?? '');
  res.json({ data: summary, meta: {} });
});

export const listSitesController = asyncHandler(async (req, res) => {
  const sites = await listProjectSites(companyId(req), req.params.projectId ?? '');
  res.json({ data: sites, meta: {} });
});

export const createSiteController = asyncHandler(async (req, res) => {
  const site = await createSite(
    companyId(req),
    req.params.projectId ?? '',
    requestBody(req),
    metadata(req),
  );
  res.status(201).json({ data: site, meta: {} });
});

export const patchSiteController = asyncHandler(async (req, res) => {
  const site = await patchSite(companyId(req), req.params.id ?? '', requestBody(req));
  res.json({ data: site, meta: {} });
});
