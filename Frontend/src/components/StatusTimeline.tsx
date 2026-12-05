import { Clock } from 'lucide-react';
import type { TimelineEvent } from '../api/types';
import { formatDateTime } from '../lib/dates';

export function StatusTimeline({ events }: { events: TimelineEvent[] }) {
  return (
    <div className="card-surface p-4 no-print">
      <div className="flex items-center gap-1.5 mb-3">
        <Clock className="w-4 h-4 text-[#64748B]" />
        <h3 className="text-xs font-semibold text-[#0F172A] uppercase tracking-wide">Status Timeline</h3>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-[#64748B]">Not yet saved.</p>
      ) : (
        <ol className="space-y-3 border-l border-[#E2E8F0] ml-1.5 pl-3.5">
          {events.map((ev) => (
            <li key={ev.id} className="relative">
              <span className="w-2 h-2 rounded-full bg-[#1E5AA8] absolute -left-[18px] top-1.5" />
              <div className="text-xs font-medium text-[#0F172A]">{ev.label}</div>
              {ev.detail && <div className="text-xs text-[#64748B] mt-0.5">{ev.detail}</div>}
              <div className="text-[11px] text-[#64748B] mt-0.5">
                {ev.actor} · {formatDateTime(ev.timestamp)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
