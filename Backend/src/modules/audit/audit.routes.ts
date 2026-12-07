import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  backupReportController,
  listBackupsController,
  runBackupController,
} from './audit.controller.js';

export function createAuditRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  const auditGuard = [authenticate, requireCompany(executor), requirePermission('view_audit')];

  // Audit-log endpoints were removed from the product; only backups remain.
  router.get('/backups', ...auditGuard, listBackupsController);
  router.post(
    '/backups/run',
    authenticate,
    requireCompany(executor),
    requirePermission('trigger_backup'),
    runBackupController,
  );
  router.get('/backups/report', backupReportController);
  return router;
}
