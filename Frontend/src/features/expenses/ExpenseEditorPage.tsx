import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard, Printer, Trash2 } from 'lucide-react';
import { getAttachmentDownloadUrl, listEntityAttachments } from '../../api/attachments';
import { isModuleMocked } from '../../api/client';
import { deleteExpense, getExpense, saveExpense, transitionExpenseStatus } from '../../api/expenses';
import type { AttachmentItem } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { AccountPicker } from '../../components/AccountPicker';
import { AttachmentDropzone } from '../../components/AttachmentDropzone';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { useAttachmentActions } from '../../components/useAttachmentActions';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { ProjectSitePicker } from '../../components/ProjectSitePicker';
import { ReasonDialog } from '../../components/ReasonDialog';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { Stepper } from '../../components/Stepper';
import { useToast } from '../../components/Toast';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDeferredNavigate } from '../../components/useDeferredNavigate';
import { TODAY_ISO } from '../../lib/dates';
import { formatTZS, mulMoney, sumMoney } from '../../lib/money';

export function ExpenseEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['expense', id],
    queryFn: () => getExpense(id!),
    enabled: !isNew && !!id,
  });

  const [date, setDate] = useState(TODAY_ISO);
  const [supplierName, setSupplierName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [accountId, setAccountId] = useState(() => (isModuleMocked('expenses') ? 'acc-5200' : ''));
  const [accountName, setAccountName] = useState(() =>
    isModuleMocked('expenses') ? 'Site Office, Safety & Utilities' : ''
  );
  const [paidFromAccountId, setPaidFromAccountId] = useState('');
  const [description, setDescription] = useState('');
  const [subtotal, setSubtotal] = useState('0.00');
  const [vatTreatment, setVatTreatment] = useState<'standard' | 'exempt' | 'non_creditable'>('standard');
  const [includeVat, setIncludeVat] = useState(true);
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<AttachmentItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  const { data: serverAttachments = [] } = useQuery({
    queryKey: ['attachments', 'expense', id],
    queryFn: () => listEntityAttachments('expense', id!),
    enabled: !isNew && !!id && !isModuleMocked('expenses'),
  });
  const attActions = useAttachmentActions('expense', isNew ? undefined : id);
  const hydratedFor = useRef<string | null>(null);

  useEffect(() => {
    // Hydrate the form once per record — refetches must not wipe user input.
    if (existing && hydratedFor.current !== existing.id) {
      hydratedFor.current = existing.id;
      setDate(existing.date);
      setSupplierName(existing.supplierName);
      setProjectId(existing.projectId);
      setProjectName(existing.projectName);
      setSiteId(existing.siteId ?? '');
      setSiteName(existing.siteName ?? '');
      setAccountId(existing.accountId);
      setAccountName(existing.accountName);
      setPaidFromAccountId(existing.paidFromAccountId ?? '');
      setDescription(existing.description);
      setSubtotal(existing.subtotal);
      setVatTreatment(existing.vatTreatment ?? 'standard');
      setIncludeVat(Number(existing.vatAmount) > 0);
      setNotes(existing.notes);
      setReceipt(existing.receiptAttachment);
      setDirty(false);
    }
  }, [existing]);

  useEffect(() => {
    if (!existing || receipt || dirty || serverAttachments.length === 0) return;
    const first = serverAttachments[0];
    setReceipt(first);
    if (first.mimeType.startsWith('image/')) {
      getAttachmentDownloadUrl(first.id)
        .then((url) => setReceipt((prev) => (prev?.id === first.id ? { ...prev, previewUrl: url } : prev)))
        .catch(() => undefined);
    }
  }, [existing, receipt, dirty, serverAttachments]);

  const vatAmount = vatTreatment !== 'exempt' && includeVat ? mulMoney(subtotal, '0.18') : '0.00';
  const total = sumMoney([subtotal, vatAmount]);
  const isLocked = existing !== undefined && existing.status !== 'draft';

  const handleSave = async () => {
    setFormError(null);
    if (!supplierName.trim() || !projectId || !accountId || !description.trim() || !paidFromAccountId) {
      setFormError(new Error('Payee, project, expense account, description, and paid-from account are required.'));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveExpense(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        date,
        supplierName,
        projectId,
        projectName,
        siteId: siteId || undefined,
        siteName: siteName || undefined,
        accountId,
        accountName,
        paidFromAccountId,
        description,
        subtotal,
        vatAmount,
        vatTreatment,
        total,
        notes,
        receiptAttachment: receipt,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['expenses'] });
      await qc.invalidateQueries({ queryKey: ['expense', saved.id] });
      pushToast({ title: 'Expense saved', message: saved.number, variant: 'success' });
      if (isNew) deferredNavigate(`/expenses/${saved.id}`, { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async (status: 'approved' | 'paid' | 'void', reason?: string) => {
    if (!existing) return;
    if (status === 'approved' && (!supplierName.trim() || !projectId || !accountId || !description.trim() || !paidFromAccountId)) {
      setFormError(new Error('Payee, project, expense account, description, and paid-from account are required.'));
      setConfirmApprove(false);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (status === 'approved' && dirty) {
        await saveExpense(companyId || 'comp-mlima', {
          id: existing.id,
          date,
          supplierName,
          projectId,
          projectName,
          siteId: siteId || undefined,
          siteName: siteName || undefined,
          accountId,
          accountName,
          paidFromAccountId,
          description,
          subtotal,
          vatAmount,
          vatTreatment,
          total,
          notes,
          receiptAttachment: receipt,
        });
        setDirty(false);
      }
      await transitionExpenseStatus(existing.id, status, reason);
      await qc.invalidateQueries({ queryKey: ['expense', existing.id] });
      await qc.invalidateQueries({ queryKey: ['expenses'] });
      pushToast({ title: `Expense ${status === 'void' ? 'cancelled' : status}`, message: existing.number, variant: status === 'void' ? 'info' : 'success' });
      setConfirmApprove(false);
      setVoidOpen(false);
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setSaving(true);
    setFormError(null);
    try {
      await deleteExpense(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.removeQueries({ queryKey: ['expense', existing.id] });
      pushToast({ title: 'Expense draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/expenses', { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmDeleteOpen(false);
    }
  };

  if (!isNew && isLoading) return <Skeleton className="h-80 w-full" />;
  if (!isNew && error) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  return (
    <div className="print-container">
      <UnsavedChangesGuard isDirty={dirty} />
      <PrintLetterhead documentTitle={existing ? `EXPENSE VOUCHER ${existing.number}` : 'EXPENSE VOUCHER'} />

      <PageHeader
        title={isNew ? 'New Expense' : `Expense ${existing?.number ?? ''}`}
        subtitle={existing ? `${existing.supplierName} · ${existing.projectName}` : 'Record a site or operating expense'}
        backTo="/expenses"
        backLabel="Back to Expenses"
        secondaryActions={
          <>
            {existing && <StatusChip status={existing.status} />}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Printer className="w-4 h-4" />
              Print Voucher
            </button>
            {!isNew && existing?.status === 'draft' && can('edit_document') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            )}
            {existing && existing.status !== 'draft' && existing.status !== 'void' && can('void_document') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setVoidOpen(true)}
                className="h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
              >
                Cancel
              </button>
            )}
            {existing && existing.status === 'draft' && can('approve_voucher') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmApprove(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#0E9F8E] hover:bg-teal-700 rounded-[6px]"
              >
                <Check className="w-4 h-4" />
                Approve
              </button>
            )}
            {existing && existing.status === 'approved' && can('pay_voucher') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleTransition('paid')}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#15803D] hover:bg-green-800 rounded-[6px]"
              >
                <CreditCard className="w-4 h-4" />
                Mark Paid
              </button>
            )}
          </>
        }
        primaryAction={
          !isLocked && can('create_document') ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              {saving ? 'Saving...' : 'Save Draft'}
            </button>
          ) : undefined
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="card-surface p-4 mb-5 no-print">
        <Stepper
          currentStepId={existing?.status ?? 'draft'}
          steps={[
            { id: 'draft', label: 'Draft', caption: 'Prepared by clerk / site' },
            { id: 'approved', label: 'Approved', caption: 'Accountant or Owner sign-off' },
            { id: 'paid', label: 'Paid', caption: 'Disbursed & posted' },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card-surface p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <DatePicker
              id="exp-date"
              label="Expense Date"
              required
              disabled={isLocked}
              value={date}
              onChange={(v) => {
                setDate(v);
                setDirty(true);
              }}
            />
            <div>
              <label htmlFor="exp-sup" className="block text-xs font-medium text-[#0F172A] mb-1">
                Vendor / Payee <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="exp-sup"
                type="text"
                disabled={isLocked}
                value={supplierName}
                onChange={(e) => {
                  setSupplierName(e.target.value);
                  setDirty(true);
                }}
                placeholder="e.g., Puma Energy Tanzania Ltd"
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>

          <ProjectSitePicker
            required
            disabled={isLocked}
            projectId={projectId}
            siteId={siteId}
            onChangeProject={(pid, pname) => {
              setProjectId(pid);
              setProjectName(pname);
              setDirty(true);
            }}
            onChangeSite={(sid, sname) => {
              setSiteId(sid);
              setSiteName(sname);
              setDirty(true);
            }}
          />

          <AccountPicker
            id="exp-account"
            label="Expense Account"
            filterTypes={['expense']}
            required
            disabled={isLocked}
            value={accountId}
            onChange={(acc) => {
              setAccountId(acc?.id ?? '');
              setAccountName(acc?.name ?? '');
              setDirty(true);
            }}
          />

          <AccountPicker
            id="exp-paid-from"
            label="Paid From"
            filterTypes={['asset']}
            filterSubtypes={['cash', 'bank']}
            required
            disabled={isLocked}
            value={paidFromAccountId}
            onChange={(acc) => {
              setPaidFromAccountId(acc?.id ?? '');
              setDirty(true);
            }}
          />

          <div>
            <label htmlFor="exp-desc" className="block text-xs font-medium text-[#0F172A] mb-1">
              Description <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="exp-desc"
              type="text"
              disabled={isLocked}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setDirty(true);
              }}
              placeholder="Purpose of expense..."
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="exp-sub" className="block text-xs font-medium text-[#0F172A] mb-1">
                Net Amount (Excl. VAT)
              </label>
              <MoneyInput
                id="exp-sub"
                disabled={isLocked}
                value={subtotal}
                onChange={(v) => {
                  setSubtotal(v);
                  setDirty(true);
                }}
              />
            </div>
            <div>
              <label htmlFor="exp-vat-treatment" className="block text-xs font-medium text-[#0F172A] mb-1">
                VAT Treatment
              </label>
              <select
                id="exp-vat-treatment"
                disabled={isLocked}
                value={vatTreatment}
                onChange={(e) => {
                  setVatTreatment(e.target.value as typeof vatTreatment);
                  setDirty(true);
                }}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="standard">VAT Purchase (claim input VAT)</option>
                <option value="exempt">Exempt Purchase (no VAT)</option>
                <option value="non_creditable">Non-creditable VAT (not claimable)</option>
              </select>
              <p className="mt-1 text-[11px] text-[#64748B] leading-snug">
                {vatTreatment === 'standard' &&
                  'Normal-rated purchase — the 18% VAT is claimed back against output VAT.'}
                {vatTreatment === 'exempt' &&
                  'Exempt supply — the seller does not charge VAT, so nothing is claimable.'}
                {vatTreatment === 'non_creditable' &&
                  'VAT was charged but cannot be claimed (e.g. entertainment) — it is added to the expense cost.'}
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-[#64748B]">Total Payable</div>
              <div className="text-base font-semibold tabular-nums text-[#0F172A]">{formatTZS(total)}</div>
            </div>
          </div>

          {vatTreatment !== 'exempt' && (
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-2 text-sm text-[#0F172A] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLocked}
                  checked={includeVat}
                  onChange={(e) => {
                    setIncludeVat(e.target.checked);
                    setDirty(true);
                  }}
                />
                <span>
                  {vatTreatment === 'non_creditable' ? 'Includes 18% VAT (not claimable)' : 'Includes 18% VAT'}
                </span>
              </label>
              {Number(vatAmount) > 0 && (
                <span className="text-xs text-[#64748B] tabular-nums">
                  VAT: {formatTZS(vatAmount)}
                  {vatTreatment === 'non_creditable' ? ' — added to expense cost' : ' — claimable input VAT'}
                </span>
              )}
            </div>
          )}

          <div>
            <label htmlFor="exp-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
              Notes
            </label>
            <textarea
              id="exp-notes"
              rows={2}
              disabled={isLocked}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                setDirty(true);
              }}
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
        </div>

        <div className="space-y-4">
          <div className="card-surface p-4 no-print">
            <AttachmentDropzone
              label="EFD Receipt Attachment"
              value={receipt}
              readOnly={isLocked}
              onPreviewItem={attActions.setPreview}
              onRemoveItem={attActions.removeItem}
              onChange={(a) => {
                setReceipt(a);
                setDirty(true);
              }}
            />
          </div>
          <div className="card-surface p-4 space-y-2 text-xs text-[#64748B]">
            <div className="font-semibold text-[#0F172A]">Printable Sign-off</div>
            <div>Approved by: <span className="text-[#0F172A]">{existing?.approvedBy ?? 'Pending'}</span></div>
            <div>Account: <span className="text-[#0F172A]">{accountName}</span></div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmApprove}
        title="Approve expense?"
        description="Approving confirms the EFD receipt and authorizes disbursement."
        confirmLabel="Approve Expense"
        loading={saving}
        onConfirm={() => handleTransition('approved')}
        onCancel={() => setConfirmApprove(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft expense?"
        description="This permanently deletes the draft expense and cannot be undone."
        confirmLabel="Delete Draft"
        tone="danger"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ReasonDialog
        open={voidOpen}
        title="Cancel expense"
        description="Cancelling reverses any posted accounting entries for this expense."
        loading={saving}
        onConfirm={(reason) => handleTransition('void', reason)}
        onCancel={() => setVoidOpen(false)}
      />

      <AttachmentPreviewDialog
        attachment={attActions.preview}
        onClose={() => attActions.setPreview(null)}
        onRename={attActions.rename}
        onDelete={attActions.remove}
      />
    </div>
  );
}
