import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

interface ReasonDialogProps {
  open: boolean;
  title: string;
  description: string;
  label?: string;
  placeholder?: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

export function ReasonDialog({
  open,
  title,
  description,
  label = 'Reason',
  placeholder = 'Enter reason for audit trail...',
  confirmLabel = 'Confirm Cancel',
  loading,
  onConfirm,
  onCancel,
}: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setReason('');
      setError('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const submit = () => {
    if (reason.trim().length < 4) {
      setError('Please enter at least 4 characters explaining why.');
      return;
    }
    onConfirm(reason.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 no-print" role="dialog" aria-modal="true">
      <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold text-[#0F172A]">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            className="text-[#64748B] hover:text-[#0F172A] p-1 rounded"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-[#64748B] mt-1.5">{description}</p>
        <div className="mt-4">
          <label htmlFor="reason-input" className="block text-xs font-medium text-[#0F172A] mb-1">
            {label} <span className="text-[#B91C1C]">*</span>
          </label>
          <textarea
            id="reason-input"
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError('');
            }}
            placeholder={placeholder}
            className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none"
          />
          {error && <p className="text-xs text-[#B91C1C] mt-1">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 mt-4">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-3.5 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={submit}
            className="px-3.5 py-2 text-sm font-medium text-white bg-[#B91C1C] hover:bg-red-800 rounded-[6px] disabled:opacity-60"
          >
            {loading ? 'Cancelling...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
