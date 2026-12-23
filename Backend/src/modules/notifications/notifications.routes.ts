import express from 'express';
import { authenticate, requireCompany, requirePermission } from '../../auth.js';
import type { Queryable } from '../../db.js';
import {
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
  unreadCountController,
} from './notifications.controller.js';

export function createNotificationsRouter(executor?: Queryable): express.Router {
  const router = express.Router();
  router.get(
    '/notifications',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    listNotificationsController,
  );
  router.get(
    '/notifications/unread-count',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    unreadCountController,
  );
  router.post(
    '/notifications/read-all',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    markAllNotificationsReadController,
  );
  router.post(
    '/notifications/:id/read',
    authenticate,
    requireCompany(executor),
    requirePermission('view_data'),
    markNotificationReadController,
  );
  return router;
}
