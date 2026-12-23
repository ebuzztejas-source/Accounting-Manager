import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import type { AppNotification } from './types';

export async function listNotifications(options?: {
  unreadOnly?: boolean;
  limit?: number;
}): Promise<AppNotification[]> {
  const params = new URLSearchParams();
  params.set('limit', String(options?.limit ?? 50));
  if (options?.unreadOnly) params.set('unread', 'true');
  const res = await apiRequest<AppNotification[]>({
    method: 'GET',
    url: `/api/v1/notifications?${params.toString()}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: [] };
    },
  });
  return res.data;
}

export async function getUnreadNotificationCount(): Promise<number> {
  const res = await apiRequest<{ count: number }>({
    method: 'GET',
    url: '/api/v1/notifications/unread-count',
    mockHandler: async () => {
      await mockDelay();
      return { data: { count: 0 } };
    },
  });
  return res.data.count;
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'POST',
    url: `/api/v1/notifications/${id}/read`,
    mockHandler: async () => {
      await mockDelay();
      return { data: { read: true } };
    },
  });
}

export async function markAllNotificationsRead(): Promise<number> {
  const res = await apiRequest<{ marked: number }>({
    method: 'POST',
    url: '/api/v1/notifications/read-all',
    mockHandler: async () => {
      await mockDelay();
      return { data: { marked: 0 } };
    },
  });
  return res.data.marked;
}
