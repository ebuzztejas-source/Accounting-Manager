import React from 'react';
import { cn } from '../lib/cn';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function ChartCard({ title, subtitle, rightSlot, children, className }: ChartCardProps) {
  return (
    <div className={cn('card-surface p-4 flex flex-col', className)}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">{title}</h2>
          {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
      <div className="flex-1 min-h-[240px]">{children}</div>
    </div>
  );
}
