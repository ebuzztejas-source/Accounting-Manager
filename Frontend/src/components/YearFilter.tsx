import { CalendarDays } from 'lucide-react';
import { yearOptions } from '../lib/dates';

interface YearFilterProps {
  value?: number | null;
  onChange: (year: number | null) => void;
}

export function YearFilter({ value, onChange }: YearFilterProps) {
  return (
    <div className="relative">
      <CalendarDays className="w-4 h-4 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        aria-label="Filter by year"
        className="h-9 pl-8 pr-8 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none appearance-none cursor-pointer"
      >
        <option value="">All years</option>
        {yearOptions().map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}
