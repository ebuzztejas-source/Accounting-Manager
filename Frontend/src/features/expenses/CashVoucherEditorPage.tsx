import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard, Download, Printer, Trash2 } from 'lucide-react';
import { getAttachmentDownloadUrl, listEntityAttachments } from '../../api/attachments';
import { deleteCashVoucher, getCashVoucher, saveCashVoucher, transitionVoucherStatus } from '../../api/expenses';
import { openDocumentPdf } from '../../api/exports';
import { isModuleMocked } from '../../api/client';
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
import { VoucherPrintSheet } from './VoucherPrintSheet';
import { ProjectSitePicker } from '../../components/ProjectSitePicker';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { Stepper } from '../../components/Stepper';
import { useToast } from '../../components/Toast';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDeferredNavigate } from '../../components/useDeferredNavigate';
import { formatDate, TODAY_ISO } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

export function CashVoucherEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['cash-voucher', id],
    queryFn: () => getCashVoucher(id!),
    enabled: !isNew && !!id,
  });

  const [date, setDate] = useState(TODAY_ISO);
  const [payeeName, setPayeeName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [accountId, setAccountId] = useState(() => (isModuleMocked('cash-vouchers') ? 'acc-5200' : ''));
  const [accountName, setAccountName] = useState(() =>
    isModuleMocked('cash-vouchers') ? 'Site Office, Safety & Utilities' : ''
  );
  const [paidFromAccountId, setPaidFromAccountId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('0.00');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<AttachmentItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmVoidOpen, setConfirmVoidOpen] = useState(false);

  const { data: serverAttachments = [] } = useQuery({
    queryKey: ['attachments', 'cash_voucher', id],
    queryFn: () => listEntityAttachments('cash_voucher', id!),
    enabled: !isNew && !!id && !isModuleMocked('cash-vouchers'),
  });
  const attActions = useAttachmentActions('cash_voucher', isNew ? undefined : id);
  const hydratedFor = useRef<string | null>(null);

  useEffect(() => {
    // Hydrate the form once per record — refetches must not wipe user input
    // (paidFromAccountId is transient and is not stored on the voucher).
    if (existing && hydratedFor.current !== existing.id) {
      hydratedFor.current = existing.id;
      setDate(existing.date);
      setPayeeName(existing.payeeName);
      setProjectId(existing.projectId);
      setProjectName(existing.projectName);
      setSiteId(existing.siteId ?? '');
      setSiteName(existing.siteName ?? '');
      setAccountId(existing.accountId);
      setAccountName(existing.accountName);
      setPaidFromAccountId('');
      setPurpose(existing.purpose);
      setAmount(existing.amount);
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

  const isLocked = existing !== undefined && existing.status !== 'draft';
  const accountsLocked = existing !== undefined && (existing.status === 'paid' || existing.status === 'void');

  const handleSave = async () => {
    setFormError(null);
    if (!payeeName.trim() || !projectId || !purpose.trim()) {
      setFormError(new Error('Payee name, project, and purpose are required.'));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveCashVoucher(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        date,
        payeeName,
        projectId,
        projectName,
        siteId: siteId || undefined,
        siteName: siteName || undefined,
        accountId,
        accountName,
        purpose,
        amount,
        notes,
        receiptAttachment: receipt,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['cash-vouchers'] });
      await qc.invalidateQueries({ queryKey: ['cash-voucher', saved.id] });
      pushToast({ title: 'Cash voucher saved', message: saved.number, variant: 'success' });
      if (isNew) deferredNavigate(`/cash-vouchers/${saved.id}`, { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async (status: 'approved' | 'paid' | 'void') => {
    if (!existing) return;
    if (status === 'approved' && (!payeeName.trim() || !projectId || !purpose.trim())) {
      setFormError(new Error('Payee name, project, and purpose are required.'));
      setConfirmApprove(false);
      return;
    }
    if (status === 'paid' && (!accountId || !paidFromAccountId)) {
      setFormError(new Error('Select the expense account and paid-from account before paying.'));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (status === 'approved' && dirty) {
        await saveCashVoucher(companyId || 'comp-mlima', {
          id: existing.id,
          date,
          payeeName,
          projectId,
          projectName,
          siteId: siteId || undefined,
          siteName: siteName || undefined,
          accountId,
          accountName,
          purpose,
          amount,
          notes,
          receiptAttachment: receipt,
        });
      }
      await transitionVoucherStatus(
        existing.id,
        status,
        status === 'paid' ? { expenseAccountId: accountId, paidFromAccountId } : undefined,
      );
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['cash-voucher', existing.id] });
      await qc.invalidateQueries({ queryKey: ['cash-vouchers'] });
      pushToast({
        title: `Voucher ${status === 'void' ? 'cancelled' : status}`,
        message: existing.number,
        variant: status === 'void' ? 'info' : 'success',
      });
      setConfirmApprove(false);
      setConfirmVoidOpen(false);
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
      await deleteCashVoucher(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['cash-vouchers'] });
      qc.removeQueries({ queryKey: ['cash-voucher', existing.id] });
      pushToast({ title: 'Cash voucher draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/cash-vouchers', { replace: true });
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
      <VoucherPrintSheet
        number={existing?.number ?? 'DRAFT'}
        date={date}
        payeeName={payeeName}
        purpose={purpose}
        amount={amount}
        accountName={accountName}
        projectName={projectName}
        siteName={siteName}
        preparedBy={existing?.preparedBy}
        approvedBy={existing?.approvedBy}
        notes={notes}
      />

      <div className="no-print">
      <PageHeader
        title={isNew ? 'New Cash Voucher' : `Cash Voucher ${existing?.number ?? ''}`}
        subtitle={existing ? `${existing.payeeName} · ${existing.projectName}` : 'Prepare a petty cash payment voucher'}
        backTo="/cash-vouchers"
        backLabel="Back to Cash Vouchers"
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
            {existing && !isModuleMocked('cash-vouchers') && (
              <button
                type="button"
                onClick={() =>
                  openDocumentPdf(`/api/v1/cash-vouchers/${existing.id}/pdf`).catch(() =>
                    pushToast({ title: 'PDF unavailable', message: 'Could not fetch the PDF from the server.', variant: 'error' })
                  )
                }
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Download className="w-4 h-4" />
                PDF
              </button>
            )}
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
            {existing && existing.status === 'approved' && can('void_document') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmVoidOpen(true)}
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
              Save Draft
            </button>
          ) : undefined
        }
      />

      </div>

      {formError ? <div className="no-print"><ErrorBanner error={formError} className="mb-4" /></div> : null}

      <div className="card-surface p-4 mb-5 no-print">
        <Stepper
          currentStepId={existing?.status ?? 'draft'}
          steps={[
            { id: 'draft', label: 'Draft', caption: 'Prepared' },
            { id: 'approved', label: 'Approved', caption: 'Accountant / Owner only' },
            { id: 'paid', label: 'Paid', caption: 'Cash disbursed' },
          ]}
        />
      </div>

      <div className="no-print grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card-surface p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <DatePicker
              id="cv-date"
              label="Voucher Date"
              required
              disabled={isLocked}
              value={date}
              onChange={(v) => {
                setDate(v);
                setDirty(true);
              }}
            />
            <div>
              <label htmlFor="cv-payee" className="block text-xs font-medium text-[#0F172A] mb-1">
                Paid To (Payee) <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="cv-payee"
                type="text"
                disabled={isLocked}
                value={payeeName}
                onChange={(e) => {
                  setPayeeName(e.target.value);
                  setDirty(true);
                }}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <AccountPicker
              id="cv-account"
              label="Expense Account"
              filterTypes={['expense']}
              disabled={accountsLocked}
              value={accountId}
              onChange={(acc) => {
                setAccountId(acc?.id ?? '');
                setAccountName(acc?.name ?? '');
                setDirty(true);
              }}
            />
            <AccountPicker
              id="cv-paid-from"
              label="Paid From"
              filterTypes={['asset']}
              filterSubtypes={['cash', 'bank']}
              disabled={accountsLocked}
              value={paidFromAccountId}
              onChange={(acc) => {
                setPaidFromAccountId(acc?.id ?? '');
                setDirty(true);
              }}
            />
            <div>
              <label htmlFor="cv-amount" className="block text-xs font-medium text-[#0F172A] mb-1">
                Amount (TZS) <span className="text-[#B91C1C]">*</span>
              </label>
              <MoneyInput
                id="cv-amount"
                disabled={isLocked}
                value={amount}
                onChange={(v) => {
                  setAmount(v);
                  setDirty(true);
                }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="cv-purpose" className="block text-xs font-medium text-[#0F172A] mb-1">
              Purpose / Particulars <span className="text-[#B91C1C]">*</span>
            </label>
            <textarea
              id="cv-purpose"
              rows={2}
              disabled={isLocked}
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                setDirty(true);
              }}
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>

          {/* Printable Voucher Layout Signature Block */}
          <div className="pt-4 border-t border-[#E2E8F0] grid grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-[#64748B]">Prepared By</div>
              <div className="font-medium text-[#0F172A] mt-3 border-t border-slate-300 pt-1">
                {existing?.preparedBy ?? 'Current User'}
              </div>
              <div className="text-[11px] text-[#64748B]">{formatDate(date)}</div>
            </div>
            <div>
              <div className="text-[#64748B]">Approved By</div>
              <div className="font-medium text-[#0F172A] mt-3 border-t border-slate-300 pt-1">
                {existing?.approvedBy ?? '__________________'}
              </div>
              <div className="text-[11px] text-[#64748B]">Accountant / Director</div>
            </div>
            <div>
              <div className="text-[#64748B]">Received By ({formatTZS(amount)})</div>
              <div className="font-medium text-[#0F172A] mt-3 border-t border-slate-300 pt-1">
                {payeeName || '__________________'}
              </div>
              <div className="text-[11px] text-[#64748B]">Signature & Date</div>
            </div>
          </div>
        </div>

        <div className="no-print space-y-4">
          <div className="card-surface p-4">
            <AttachmentDropzone
              label="Supporting Receipt / Slip"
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
        </div>
      </div>

      <ConfirmDialog
        open={confirmApprove}
        title="Approve cash voucher?"
        description="Only an accountant or owner may approve petty cash disbursements."
        confirmLabel="Approve Voucher"
        loading={saving}
        onConfirm={() => handleTransition('approved')}
        onCancel={() => setConfirmApprove(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft cash voucher?"
        description="This permanently deletes the draft cash voucher and cannot be undone."
        confirmLabel="Delete Draft"
        tone="danger"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmDialog
        open={confirmVoidOpen}
        title="Cancel approved cash voucher?"
        description="Cancelling marks this voucher cancelled so it can no longer be disbursed."
        confirmLabel="Cancel Voucher"
        tone="danger"
        loading={saving}
        onConfirm={() => handleTransition('void')}
        onCancel={() => setConfirmVoidOpen(false)}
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
