import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createProjectController,
  createSiteController,
  getProjectController,
  listProjectsController,
  listSitesController,
  patchProjectController,
  patchSiteController,
  projectSummaryController,
} from './projects.controller.js';

export function createProjectsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/projects',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listProjectsController,
  );
  router.post(
    '/projects',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    createProjectController,
  );
  router.get(
    '/projects/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getProjectController,
  );
  router.patch(
    '/projects/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchProjectController,
  );
  router.get(
    '/projects/:id/summary',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    projectSummaryController,
  );
  router.get(
    '/projects/:projectId/sites',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listSitesController,
  );
  router.post(
    '/projects/:projectId/sites',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    createSiteController,
  );
  router.patch(
    '/sites/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchSiteController,
  );
  return router;
}
