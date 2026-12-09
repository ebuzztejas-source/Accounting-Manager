import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  approveVoucherController,
  createVoucherController,
  deleteVoucherController,
  getVoucherController,
  listVouchersController,
  patchVoucherController,
  payVoucherController,
  voidVoucherController,
} from './vouchers.controller.js';

export function createVouchersRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/cash-vouchers',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listVouchersController,
  );
  router.post(
    '/cash-vouchers',
    authenticate,
    requireCompany(executor),
    requirePermission('create_document'),
    createVoucherController,
  );
  router.get(
    '/cash-vouchers/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    getVoucherController,
  );
  router.patch(
    '/cash-vouchers/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    patchVoucherController,
  );
  router.post(
    '/cash-vouchers/:id/approve',
    authenticate,
    requireCompany(executor),
    requirePermission('approve_voucher'),
    approveVoucherController,
  );
  router.post(
    '/cash-vouchers/:id/pay',
    authenticate,
    requireCompany(executor),
    requirePermission('pay_voucher'),
    payVoucherController,
  );
  router.post(
    '/cash-vouchers/:id/void',
    authenticate,
    requireCompany(executor),
    requirePermission('void_document'),
    voidVoucherController,
  );
  router.delete(
    '/cash-vouchers/:id',
    authenticate,
    requireCompany(executor),
    requirePermission('edit_document'),
    deleteVoucherController,
  );
  return router;
}
