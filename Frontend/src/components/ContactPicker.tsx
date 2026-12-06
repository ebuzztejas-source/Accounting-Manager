import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { createContact, listContacts } from '../api/contacts';
import type { Contact, ContactType } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useToast } from './Toast';

interface ContactPickerProps {
  id?: string;
  label: string;
  type: 'client' | 'supplier';
  value: string;
  onChange: (contact: Contact | null) => void;
  error?: string;
  disabled?: boolean;
  required?: boolean;
}

export function ContactPicker({
  id,
  label,
  type,
  value,
  onChange,
  error,
  disabled,
  required,
}: ContactPickerProps) {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTin, setNewTin] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const { data } = useQuery({
    queryKey: ['contacts-picker', companyId, type],
    queryFn: () => listContacts({ companyId: companyId || 'comp-mlima', type, limit: 100 }),
    enabled: !!companyId,
  });

  const contacts = data?.items ?? [];

  const handleQuickAdd = async () => {
    if (!newName.trim() || !companyId) return;
    setSaving(true);
    try {
      const { contact: created, warnings } = await createContact(companyId, {
        type: type as ContactType,
        name: newName.trim(),
        tin: newTin.trim() || '100-000-000',
        phone: newPhone.trim() || '+255 700 000 000',
        email: newEmail.trim() || 'accounts@example.co.tz',
        address: 'Dar es Salaam, Tanzania',
        creditLimit: '25000000.00',
      });
      await qc.invalidateQueries({ queryKey: ['contacts-picker', companyId] });
      onChange(created);
      setQuickAddOpen(false);
      setNewName('');
      setNewTin('');
      setNewPhone('');
      setNewEmail('');
      pushToast({ title: `${type === 'client' ? 'Client' : 'Supplier'} added`, message: created.name, variant: 'success' });
      warnings.forEach((w) => pushToast({ title: 'Warning', message: w, variant: 'warning' }));
    } catch (err) {
      pushToast({ title: 'Could not add contact', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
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
        {!disabled && can('create_document') && (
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
        onChange={(e) => {
          const selected = contacts.find((c) => c.id === e.target.value) ?? null;
          onChange(selected);
        }}
        className={`w-full h-9 px-2.5 text-sm bg-white border rounded-[6px] text-[#0F172A] focus:outline-none disabled:bg-slate-50 ${
          error ? 'border-[#B91C1C]' : 'border-[#E2E8F0] focus:border-[#1E5AA8]'
        }`}
      >
        <option value="">Select {type}...</option>
        {contacts.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} (TIN: {c.tin})
          </option>
        ))}
      </select>
      {error && <p className="text-xs text-[#B91C1C] mt-1">{error}</p>}

      {quickAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Quick add {type === 'client' ? 'client' : 'supplier'}
              </h3>
              <button type="button" onClick={() => setQuickAddOpen(false)} className="text-[#64748B] hover:text-[#0F172A]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="qa-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Company / Person Name *
                </label>
                <input
                  id="qa-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Kilimanjaro Hardware Ltd"
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-tin" className="block text-xs font-medium text-[#0F172A] mb-1">
                    TRA TIN
                  </label>
                  <input
                    id="qa-tin"
                    type="text"
                    value={newTin}
                    onChange={(e) => setNewTin(e.target.value)}
                    placeholder="100-123-456"
                    className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                  />
                </div>
                <div>
                  <label htmlFor="qa-phone" className="block text-xs font-medium text-[#0F172A] mb-1">
                    Phone
                  </label>
                  <input
                    id="qa-phone"
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+255 754 000 000"
                    className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="qa-email" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Email
                </label>
                <input
                  id="qa-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="accounts@company.co.tz"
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
                disabled={saving || !newName.trim()}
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
