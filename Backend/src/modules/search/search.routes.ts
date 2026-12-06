import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import { globalSearchController } from './search.controller.js';

export function createSearchRouter(): express.Router {
  const router = express.Router();
  router.get(
    '/search',
    authenticate,
    requireCompany(),
    requirePermission('view_data'),
    globalSearchController,
  );
  return router;
}
