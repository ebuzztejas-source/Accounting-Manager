import { cn } from '../lib/cn';

interface DatePickerProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  error?: string;
  className?: string;
  required?: boolean;
}

export function DatePicker({
  id,
  label,
  value,
  onChange,
  disabled,
  error,
  className,
  required,
}: DatePickerProps) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[#0F172A] mb-1">
          {label}
          {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
        </label>
      )}
      <input
        id={id}
        type="date"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'w-full h-9 px-2.5 text-sm tabular-nums bg-white border rounded-[6px] text-[#0F172A] focus:outline-none disabled:bg-slate-50 disabled:text-[#64748B]',
          error ? 'border-[#B91C1C]' : 'border-[#E2E8F0] focus:border-[#1E5AA8]'
        )}
      />
      {error && <p className="text-xs text-[#B91C1C] mt-1">{error}</p>}
    </div>
  );
}
