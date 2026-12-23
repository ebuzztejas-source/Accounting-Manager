import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import {
  listNotifications,
  markAllRead,
  markRead,
  parseNotificationQuery,
  unreadCount,
} from './notifications.service.js';

function userId(req: Request): string {
  const id = req.auth?.userId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return id;
}

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const listNotificationsController = asyncHandler(async (req, res) => {
  const { unreadOnly, limit } = parseNotificationQuery(req.query as Record<string, unknown>);
  const notifications = await listNotifications(userId(req), companyId(req), {
    unreadOnly,
    limit,
  });
  res.json({ data: notifications, meta: {} });
});

export const unreadCountController = asyncHandler(async (req, res) => {
  const count = await unreadCount(userId(req), companyId(req));
  res.json({ data: { count }, meta: {} });
});

export const markNotificationReadController = asyncHandler(async (req, res) => {
  const id = req.params.id ?? '';
  const marked = await markRead(userId(req), companyId(req), id);
  if (!marked) {
    throw new AppError('NOT_FOUND', 'The notification was not found.', {
      layer: 'repository/SQL',
    });
  }
  res.json({ data: { read: true }, meta: {} });
});

export const markAllNotificationsReadController = asyncHandler(async (req, res) => {
  const marked = await markAllRead(userId(req), companyId(req));
  res.json({ data: { marked }, meta: {} });
});
