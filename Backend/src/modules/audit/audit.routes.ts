import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  backupReportController,
  entityHistoryController,
  listAuditLogsController,
  listBackupsController,
  runBackupController,
} from './audit.controller.js';

export function createAuditRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  const auditGuard = [authenticate, requireCompany(executor), requirePermission('view_audit')];

  router.get('/audit', ...auditGuard, listAuditLogsController);
  router.get('/audit/history/:entityType/:entityId', ...auditGuard, entityHistoryController);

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
