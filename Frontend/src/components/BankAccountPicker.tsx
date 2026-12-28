import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { createBankAccount, listBankAccounts } from '../api/banking';
import type { BankAccount } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useToast } from './Toast';

interface BankAccountPickerProps {
  id?: string;
  label: string;
  value: string;
  onChange: (bankAccountId: string) => void;
  required?: boolean;
  disabled?: boolean;
}

/** Bank account dropdown with a quick-add dialog (bank name + account name). */
export function BankAccountPicker({
  id,
  label,
  value,
  onChange,
  required,
  disabled,
}: BankAccountPickerProps) {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [saving, setSaving] = useState(false);

  const { data: banks = [] } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const handleQuickAdd = async () => {
    if (!bankName.trim() || !accountName.trim()) return;
    setSaving(true);
    try {
      const created: BankAccount = await createBankAccount({
        bankName: bankName.trim(),
        accountName: accountName.trim(),
        accountNumber: accountNumber.trim() || undefined,
      });
      await qc.invalidateQueries({ queryKey: ['bank-accounts', companyId] });
      onChange(created.id);
      setQuickAddOpen(false);
      setBankName('');
      setAccountName('');
      setAccountNumber('');
      pushToast({ title: 'Bank account added', message: `${created.bankName} — ${created.name}`, variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Could not add account', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label htmlFor={id} className="block text-xs font-medium text-[#0F172A]">
          {label}
          {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
        </label>
        {!disabled && can('manage_settings') && (
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-[#1E5AA8] hover:underline"
          >
            <Plus className="w-3 h-3" />
            Quick add
          </button>
        )}
      </div>
      <select
        id={id}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:outline-none disabled:bg-slate-50"
      >
        <option value="">Select account...</option>
        {banks.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} ({b.accountNumber})
          </option>
        ))}
      </select>

      {quickAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#0F172A]">Quick add bank account</h3>
              <button type="button" onClick={() => setQuickAddOpen(false)} className="text-[#64748B] hover:text-[#0F172A]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="qa-bank-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Bank Name *
                </label>
                <input
                  id="qa-bank-name"
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g., NMB, CRDB, Exim"
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <div>
                <label htmlFor="qa-account-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Account Name *
                </label>
                <input
                  id="qa-account-name"
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="e.g., Main Operating Account"
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <div>
                <label htmlFor="qa-account-number" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Account Number
                </label>
                <input
                  id="qa-account-number"
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="e.g., 2011 0045 6789"
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setQuickAddOpen(false)}
                className="px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !bankName.trim() || !accountName.trim()}
                onClick={handleQuickAdd}
                className="px-3.5 py-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save & Select'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
