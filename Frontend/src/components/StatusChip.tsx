import { cn } from '../lib/cn';

export type StatusValue =
  | 'draft'
  | 'posted'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'void'
  | 'approved'
  | 'reversed'
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'ok'
  | 'stale'
  | 'failing'
  | 'active'
  | 'completed'
  | 'planning'
  | 'on_hold'
  | 'recovered'
  | 'in_progress'
  | 'pending'
  | 'rejected'
  | 'converted'
  | 'cancelled';

const STATUS_STYLES: Record<string, { label: string; classes: string }> = {
  draft: { label: 'Draft', classes: 'bg-slate-100 text-slate-700 border-slate-200' },
  posted: { label: 'Posted', classes: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200' },
  partially_paid: { label: 'Partially paid', classes: 'bg-[#FEF3C7] text-[#B45309] border-amber-200' },
  paid: { label: 'Paid', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  overdue: { label: 'Overdue', classes: 'bg-[#FEE2E2] text-[#B91C1C] border-red-200' },
  void: { label: 'Cancelled', classes: 'bg-slate-100 text-slate-500 border-slate-200 line-through' },
  approved: { label: 'Approved', classes: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200' },
  reversed: { label: 'Reversed', classes: 'bg-slate-100 text-slate-600 border-slate-200 line-through' },
  queued: { label: 'Queued', classes: 'bg-slate-100 text-slate-700 border-slate-200' },
  running: { label: 'Running', classes: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200' },
  done: { label: 'Done', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  failed: { label: 'Failed', classes: 'bg-[#FEE2E2] text-[#B91C1C] border-red-200' },
  ok: { label: 'OK', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  stale: { label: 'Stale', classes: 'bg-[#FEF3C7] text-[#B45309] border-amber-200' },
  failing: { label: 'Failing', classes: 'bg-[#FEE2E2] text-[#B91C1C] border-red-200' },
  active: { label: 'Active', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  completed: { label: 'Completed', classes: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200' },
  planning: { label: 'Planning', classes: 'bg-slate-100 text-slate-700 border-slate-200' },
  on_hold: { label: 'On hold', classes: 'bg-[#FEF3C7] text-[#B45309] border-amber-200' },
  recovered: { label: 'Recovered', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  in_progress: { label: 'In progress', classes: 'bg-[#FEF3C7] text-[#B45309] border-amber-200' },
  pending: { label: 'Pending', classes: 'bg-[#FEF3C7] text-[#B45309] border-amber-200' },
  rejected: { label: 'Rejected', classes: 'bg-[#FEE2E2] text-[#B91C1C] border-red-200' },
  converted: { label: 'Converted', classes: 'bg-[#DCFCE7] text-[#15803D] border-green-200' },
  cancelled: { label: 'Cancelled', classes: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export function StatusChip({ status, className }: { status: string; className?: string }) {
  const cfg = STATUS_STYLES[status] ?? {
    label: status.replace(/_/g, ' '),
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0',
        cfg.classes,
        className
      )}
    >
      {cfg.label}
    </span>
  );
}
