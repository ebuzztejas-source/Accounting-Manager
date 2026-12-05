import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  createTaxRateController,
  listTaxRatesController,
  patchTaxRateController,
} from './taxrates.controller.js';

export function createTaxRatesRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/tax-rates',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listTaxRatesController,
  );
  router.post(
    '/tax-rates',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    createTaxRateController,
  );
  router.patch(
    '/tax-rates/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('manage_settings'),
    patchTaxRateController,
  );
  return router;
}
