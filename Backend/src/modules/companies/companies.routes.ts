import express from 'express';
import {
  authenticate,
  requireCompany,
  requireCompanyParam,
  requirePermission,
  requireRole,
} from '../../auth.js';
import { singleFile } from '../../lib/multipart.js';
import type { Queryable } from '../../db.js';
import {
  createCompanyController,
  getCompanyController,
  getCompanyImageController,
  getSettingsController,
  listCompaniesController,
  lockDateController,
  patchCompanyController,
  patchSettingsController,
  uploadLetterheadController,
  uploadLogoController,
} from './companies.controller.js';

export function createCompaniesRouter(executor?: Queryable): express.Router {
  const router = express.Router();

  router.get('/companies', authenticate, listCompaniesController);
  router.post('/companies', authenticate, createCompanyController);
  router.get(
    '/companies/:id',
    authenticate,
    requireCompanyParam('id', executor),
    getCompanyController,
  );
  router.patch(
    '/companies/:id',
    authenticate,
    requireCompanyParam('id', executor),
    requireRole('owner', 'accountant'),
    patchCompanyController,
  );
  router.post(
    '/companies/:id/logo',
    authenticate,
    requireCompanyParam('id', executor),
    requireRole('owner', 'accountant'),
    singleFile('file'),
    uploadLogoController,
  );
  router.get(
    '/companies/:id/images/:kind',
    authenticate,
    requireCompanyParam('id', executor),
    getCompanyImageController,
  );
  router.post(
    '/companies/:id/letterhead',
    authenticate,
    requireCompanyParam('id', executor),
    requireRole('owner', 'accountant'),
    singleFile('file'),
    uploadLetterheadController,
  );
  router.post(
    '/companies/:id/lock-date',
    authenticate,
    requireCompanyParam('id', executor),
    requireRole('owner'),
    lockDateController,
  );

  router.get(
    '/settings',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getSettingsController,
  );
  router.patch(
    '/settings',
    authenticate,
    requireCompany(executor),
    requireRole('owner'),
    patchSettingsController,
  );

  return router;
}
