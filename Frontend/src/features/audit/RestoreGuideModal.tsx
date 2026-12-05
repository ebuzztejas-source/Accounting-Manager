import { useEffect } from 'react';
import { ShieldCheck, X } from 'lucide-react';

export function RestoreGuideModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
      <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-lg w-full p-5">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#0E9F8E]" />
            <h2 className="text-base font-semibold text-[#0F172A]">Database & Receipt Restore Guide</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#64748B] hover:text-[#0F172A]"
            aria-label="Close restore guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-sm text-[#0F172A] list-decimal pl-5">
          <li>
            <span className="font-medium">Verify SHA-256 checksum:</span> Confirm the snapshot checksum matches the audit log before initiating point-in-time recovery.
          </li>
          <li>
            <span className="font-medium">Set Period Lock Date:</span> Before restoring a partial company ledger, lock all active users out of postings to prevent split entries.
          </li>
          <li>
            <span className="font-medium">Stage to recovery environment:</span> Restore PostgreSQL snapshot and EFD receipt object bucket to a staging instance and run Trial Balance verification.
          </li>
          <li>
            <span className="font-medium">Promote & audit:</span> Once Debits equal Credits and bank statement balances match, switch live traffic and record the restore event in Activity Log.
          </li>
        </ol>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
}
