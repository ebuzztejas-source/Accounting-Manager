import { useQuery } from '@tanstack/react-query';
import { listAccounts } from '../api/accounting';
import type { Account, AccountType } from '../api/types';
import { useAuth } from '../auth/AuthContext';

interface AccountPickerProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (account: Account | null) => void;
  filterTypes?: AccountType[];
  /** When set, only accounts whose subType is in this list are shown. */
  filterSubtypes?: string[];
  error?: string;
  disabled?: boolean;
  required?: boolean;
}

export function AccountPicker({
  id,
  label,
  value,
  onChange,
  filterTypes,
  filterSubtypes,
  error,
  disabled,
  required,
}: AccountPickerProps) {
  const { companyId } = useAuth();
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts-picker', companyId],
    queryFn: () => listAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const filtered = (filterTypes ? accounts.filter((a) => filterTypes.includes(a.type)) : accounts)
    .filter((a) => a.active)
    .filter((a) => !filterSubtypes || filterSubtypes.includes(a.subType));

  return (
    <div>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[#0F172A] mb-1">
          {label}
          {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
        </label>
      )}
      <select
        id={id}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          const found = filtered.find((a) => a.id === e.target.value) ?? null;
          onChange(found);
        }}
        className={`w-full h-9 px-2.5 text-sm bg-white border rounded-[6px] text-[#0F172A] focus:outline-none disabled:bg-slate-50 ${
          error ? 'border-[#B91C1C]' : 'border-[#E2E8F0] focus:border-[#1E5AA8]'
        }`}
      >
        <option value="">Select account...</option>
        {filtered.map((acc) => (
          <option key={acc.id} value={acc.id}>
            {acc.code} — {acc.name}
          </option>
        ))}
      </select>
      {error && <p className="text-xs text-[#B91C1C] mt-1">{error}</p>}
    </div>
  );
}
