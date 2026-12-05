import React, { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { formatMoneyNumber, parseMoneyInput } from '../lib/money';

interface MoneyInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export function MoneyInput({
  id,
  value,
  onChange,
  disabled,
  placeholder = '0.00',
  className,
  ariaLabel,
  onKeyDown,
}: MoneyInputProps) {
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState(value);

  useEffect(() => {
    if (!focused) {
      setRaw(formatMoneyNumber(value));
    }
  }, [value, focused]);

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder={placeholder}
      value={focused ? raw : formatMoneyNumber(value)}
      onFocus={() => {
        setFocused(true);
        setRaw(value === '0.00' ? '' : value.replace(/,/g, ''));
      }}
      onChange={(e) => {
        const cleaned = e.target.value.replace(/[^0-9.-]/g, '');
        setRaw(cleaned);
        onChange(parseMoneyInput(cleaned));
      }}
      onBlur={() => {
        setFocused(false);
        const normalized = parseMoneyInput(raw);
        onChange(normalized);
        setRaw(formatMoneyNumber(normalized));
      }}
      onKeyDown={onKeyDown}
      className={cn(
        'w-full h-9 px-2.5 text-sm text-right tabular-nums bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50 disabled:text-[#64748B]',
        className
      )}
    />
  );
}
