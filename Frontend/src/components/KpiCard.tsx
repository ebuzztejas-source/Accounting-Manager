import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { formatTZS, percentChange } from '../lib/money';
import { cn } from '../lib/cn';

interface KpiCardProps {
  label: string;
  value: string;
  previousValue?: string;
  invertTrendColor?: boolean;
  helperText?: string;
  className?: string;
}

export function KpiCard({
  label,
  value,
  previousValue,
  invertTrendColor,
  helperText,
  className,
}: KpiCardProps) {
  const delta = previousValue !== undefined ? percentChange(value, previousValue) : null;

  let trendClasses = 'text-[#64748B]';
  if (delta) {
    if (delta.direction === 'up') {
      trendClasses = invertTrendColor ? 'text-[#B91C1C]' : 'text-[#15803D]';
    } else if (delta.direction === 'down') {
      trendClasses = invertTrendColor ? 'text-[#15803D]' : 'text-[#B91C1C]';
    }
  }

  return (
    <div className={cn('card-surface p-4 flex flex-col justify-between', className)}>
      <div className="text-xs font-medium text-[#64748B]">{label}</div>
      <div className="text-lg font-semibold text-[#0F172A] tabular-nums mt-1.5 truncate" title={formatTZS(value)}>
        {formatTZS(value)}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
        {delta ? (
          <span className={cn('inline-flex items-center gap-0.5 font-medium tabular-nums', trendClasses)}>
            {delta.direction === 'up' && <ArrowUpRight className="w-3.5 h-3.5" />}
            {delta.direction === 'down' && <ArrowDownRight className="w-3.5 h-3.5" />}
            {delta.direction === 'flat' && <Minus className="w-3.5 h-3.5" />}
            <span>{delta.pct} vs last month</span>
          </span>
        ) : (
          <span className="text-[#64748B]">{helperText ?? ''}</span>
        )}
      </div>
    </div>
  );
}
