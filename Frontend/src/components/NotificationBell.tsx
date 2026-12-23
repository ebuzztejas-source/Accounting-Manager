import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications';
import { useAuth } from '../auth/AuthContext';
import { cn } from '../lib/cn';
import { formatDateTime } from '../lib/dates';

export function NotificationBell() {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  const { data: unread } = useQuery({
    queryKey: ['notifications', 'unread-count', companyId],
    queryFn: getUnreadNotificationCount,
    refetchInterval: 60_000,
    enabled: !!companyId,
  });

  const { data: items } = useQuery({
    queryKey: ['notifications', 'list', companyId],
    queryFn: () => listNotifications({ limit: 10 }),
    enabled: open && !!companyId,
  });

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const onItemClick = async (id: string, link: string | null, read: boolean) => {
    setOpen(false);
    if (!read) {
      await markNotificationRead(id).catch(() => undefined);
      invalidate();
    }
    if (link) navigate(link);
  };

  const onMarkAll = async () => {
    await markAllNotificationsRead().catch(() => undefined);
    invalidate();
  };

  const count = unread ?? 0;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative p-2 rounded-[6px] text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100"
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
      >
        <Bell className="w-4 h-4" />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#B91C1C] text-white text-[10px] font-semibold flex items-center justify-center">
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-80 bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg z-40">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#E2E8F0]">
            <span className="text-sm font-semibold text-[#0F172A]">Notifications</span>
            {count > 0 && (
              <button
                type="button"
                onClick={onMarkAll}
                className="text-xs text-[#1E5AA8] hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {(items ?? []).length === 0 && (
              <div className="px-3 py-6 text-sm text-[#64748B] text-center">
                No notifications yet
              </div>
            )}
            {(items ?? []).map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => onItemClick(n.id, n.link, Boolean(n.readAt))}
                className={cn(
                  'w-full text-left px-3 py-2.5 border-b border-[#F1F5F9] hover:bg-[#F8FAFC]',
                  !n.readAt && 'bg-[#EFF6FF]/60',
                )}
              >
                <div className="flex items-start gap-2">
                  {!n.readAt && <span className="mt-1.5 w-2 h-2 rounded-full bg-[#1E5AA8] shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#0F172A] truncate">{n.title}</div>
                    {n.body && (
                      <div className="text-xs text-[#64748B] mt-0.5 line-clamp-2">{n.body}</div>
                    )}
                    <div className="text-[11px] text-[#94A3B8] mt-1">
                      {formatDateTime(n.createdAt)}
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
