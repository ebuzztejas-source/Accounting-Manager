import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CreditCard, Download, Printer, Trash2 } from 'lucide-react';
import { getAttachmentDownloadUrl, listEntityAttachments } from '../../api/attachments';
import { checkDuplicateSupplierBillNumber, deleteBill, getBill, saveBill, voidBill } from '../../api/purchases';
import { openDocumentPdf } from '../../api/exports';
import { isModuleMocked } from '../../api/client';
import type { AttachmentItem, Bill, LineItem } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentDropzone } from '../../components/AttachmentDropzone';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { useAttachmentActions } from '../../components/useAttachmentActions';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ContactPicker } from '../../components/ContactPicker';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { createEmptyLineItem, LineItemsEditor } from '../../components/LineItemsEditor';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { ProjectSitePicker } from '../../components/ProjectSitePicker';
import { ReasonDialog } from '../../components/ReasonDialog';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { StatusTimeline } from '../../components/StatusTimeline';
import { useToast } from '../../components/Toast';
import { TotalsBox } from '../../components/TotalsBox';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDeferredNavigate } from '../../components/useDeferredNavigate';
import { TODAY_ISO } from '../../lib/dates';
import { subMoney, sumMoney } from '../../lib/money';

export function BillEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['bill', id],
    queryFn: () => getBill(id!),
    enabled: !isNew && !!id,
  });

  const [supplierId, setSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierBillNumber, setSupplierBillNumber] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [issueDate, setIssueDate] = useState(TODAY_ISO);
  const [dueDate, setDueDate] = useState('2027-01-03');
  const [currency, setCurrency] = useState('TZS');
  const [lineItems, setLineItems] = useState<LineItem[]>([createEmptyLineItem()]);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('Net 30 days.');
  const [receiptAttachment, setReceiptAttachment] = useState<AttachmentItem | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [confirmPostOpen, setConfirmPostOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  const { data: serverAttachments = [] } = useQuery({
    queryKey: ['attachments', 'bill', id],
    queryFn: () => listEntityAttachments('bill', id!),
    enabled: !isNew && !!id && !isModuleMocked('bills'),
  });
  const attActions = useAttachmentActions('bill', isNew ? undefined : id);

  useEffect(() => {
    if (existing) {
      setSupplierId(existing.supplierId);
      setSupplierName(existing.supplierName);
      setSupplierBillNumber(existing.supplierBillNumber);
      setProjectId(existing.projectId);
      setProjectName(existing.projectName);
      setSiteId(existing.siteId ?? '');
      setSiteName(existing.siteName ?? '');
      setIssueDate(existing.issueDate);
      setDueDate(existing.dueDate);
      setCurrency(existing.currency);
      setLineItems(existing.lineItems.length > 0 ? existing.lineItems : [createEmptyLineItem()]);
      setNotes(existing.notes);
      setTerms(existing.terms);
      setReceiptAttachment(existing.receiptAttachment);
      setDirty(false);
    }
  }, [existing]);

  useEffect(() => {
    if (!existing || receiptAttachment || dirty || serverAttachments.length === 0) return;
    const first = serverAttachments[0];
    setReceiptAttachment(first);
    if (first.mimeType.startsWith('image/')) {
      getAttachmentDownloadUrl(first.id)
        .then((url) => setReceiptAttachment((prev) => (prev?.id === first.id ? { ...prev, previewUrl: url } : prev)))
        .catch(() => undefined);
    }
  }, [existing, receiptAttachment, dirty, serverAttachments]);

  const duplicateBill = useMemo(
    () =>
      checkDuplicateSupplierBillNumber(
        companyId || 'comp-mlima',
        supplierId,
        supplierBillNumber,
        isNew ? undefined : id
      ),
    [companyId, supplierId, supplierBillNumber, isNew, id]
  );

  const subtotal = useMemo(() => sumMoney(lineItems.map((l) => l.lineSubtotal)), [lineItems]);
  const vatTotal = useMemo(() => sumMoney(lineItems.map((l) => l.vatAmount)), [lineItems]);
  const total = useMemo(() => sumMoney(lineItems.map((l) => l.lineTotal)), [lineItems]);
  const paidAmount = existing?.paidAmount ?? '0.00';
  const balanceDue = existing?.status === 'void' ? '0.00' : subMoney(total, paidAmount);
  const isLocked = existing !== undefined && existing.status !== 'draft';

  const handleSave = async (postNow: boolean) => {
    setFormError(null);
    setReceiptError('');
    if (!receiptAttachment) {
      setReceiptError('A supplier EFD receipt or tax invoice upload is required.');
      setFormError(new Error('Please upload the required supplier receipt at the top of the form.'));
      setConfirmPostOpen(false);
      return;
    }
    if (!supplierId || !supplierBillNumber.trim() || !projectId) {
      setFormError(new Error('Supplier, supplier bill number, and project are required.'));
      setConfirmPostOpen(false);
      return;
    }

    setSaving(true);
    try {
      const saved: Bill = await saveBill(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        supplierId,
        supplierName,
        supplierBillNumber: supplierBillNumber.trim(),
        projectId,
        projectName,
        siteId: siteId || undefined,
        siteName: siteName || undefined,
        issueDate,
        dueDate,
        currency,
        lineItems,
        notes,
        terms,
        receiptAttachment,
        postNow,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['bills'] });
      await qc.invalidateQueries({ queryKey: ['bill', saved.id] });
      await qc.invalidateQueries({ queryKey: ['receipts'] });
      pushToast({
        title: postNow ? 'Bill posted to payables' : 'Bill draft saved',
        message: saved.number,
        variant: 'success',
      });
      if (isNew) deferredNavigate(`/purchases/bills/${saved.id}`, { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmPostOpen(false);
    }
  };

  const handleVoid = async (reason: string) => {
    if (!existing) return;
    setSaving(true);
    try {
      await voidBill(existing.id, reason);
      await qc.invalidateQueries({ queryKey: ['bill', existing.id] });
      await qc.invalidateQueries({ queryKey: ['bills'] });
      pushToast({ title: 'Bill cancelled', message: existing.number, variant: 'info' });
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
    try {
      await deleteBill(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['bills'] });
      qc.removeQueries({ queryKey: ['bill', existing.id] });
      pushToast({ title: 'Bill draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/purchases/bills', { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmDeleteOpen(false);
    }
  };

  if (!isNew && isLoading) return <Skeleton className="h-96 w-full" />;
  if (!isNew && error) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  return (
    <div className="print-container">
      <UnsavedChangesGuard isDirty={dirty} />
      <PrintLetterhead documentTitle={existing ? `SUPPLIER BILL ${existing.number}` : 'SUPPLIER BILL'} />

      <PageHeader
        title={isNew ? 'New Supplier Bill' : `Bill ${existing?.number ?? ''}`}
        subtitle={existing ? `${existing.supplierName} · Ref ${existing.supplierBillNumber}` : 'Record a supplier bill with required EFD receipt scan'}
        backTo="/purchases/bills"
        backLabel="Back to Bills"
        secondaryActions={
          <>
            {existing && <StatusChip status={existing.status} />}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Printer className="w-4 h-4" />
              Print
            </button>
            <button
              type="button"
              onClick={() => {
                if (existing && !isModuleMocked('bills')) {
                  openDocumentPdf(`/api/v1/bills/${existing.id}/pdf`).catch(() =>
                    pushToast({ title: 'PDF unavailable', message: 'Could not fetch the PDF from the server.', variant: 'error' })
                  );
                } else {
                  window.print();
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Download className="w-4 h-4" />
              PDF
            </button>
            {existing && Number(existing.balanceDue) > 0 && existing.status !== 'draft' && existing.status !== 'void' && can('post_document') && (
              <button
                type="button"
                onClick={() => navigate(`/purchases/payments/new?supplierId=${existing.supplierId}`)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0E9F8E] bg-white border border-[#0E9F8E] hover:bg-teal-50 rounded-[6px]"
              >
                <CreditCard className="w-4 h-4" />
                Pay Supplier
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
            {existing && existing.status !== 'draft' && existing.status !== 'void' && can('void_document') && (
              <button
                type="button"
                onClick={() => setVoidOpen(true)}
                className="h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
              >
                Cancel
              </button>
            )}
            {!isLocked && can('create_document') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                Save Draft
              </button>
            )}
          </>
        }
        primaryAction={
          !isLocked && can('post_document') ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmPostOpen(true)}
              className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              Post Bill
            </button>
          ) : undefined
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        <div className="lg:col-span-3 space-y-5">
          {/* REQUIRED receipt upload area at top of the form with image preview */}
          <div className="card-surface p-4 no-print">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="md:col-span-2">
                <AttachmentDropzone
                  label="Required Supplier Tax Invoice / EFD Receipt"
                  required
                  value={receiptAttachment}
                  error={receiptError}
                  readOnly={isLocked}
                  helperText="Required before saving or posting. Supports JPG, PNG, SVG, or PDF."
                  onPreviewItem={attActions.setPreview}
                  onRemoveItem={attActions.removeItem}
                  onChange={(att) => {
                    setReceiptAttachment(att);
                    setReceiptError('');
                    setDirty(true);
                  }}
                />
              </div>
              <div className="border border-[#E2E8F0] rounded-[6px] bg-slate-50 p-2 flex items-center justify-center min-h-[120px]">
                {receiptAttachment && receiptAttachment.mimeType.startsWith('image/') && receiptAttachment.previewUrl ? (
                  <img
                    src={receiptAttachment.previewUrl}
                    alt={receiptAttachment.fileName}
                    className="max-h-40 object-contain rounded"
                  />
                ) : receiptAttachment ? (
                  <span className="text-xs text-[#0F172A] font-medium truncate max-w-full px-2">
                    {receiptAttachment.fileName}
                  </span>
                ) : (
                  <span className="text-xs text-[#64748B]">Receipt preview appears here</span>
                )}
              </div>
            </div>
          </div>

          <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <ContactPicker
              id="bill-supplier"
              label="Supplier"
              type="supplier"
              required
              disabled={isLocked}
              value={supplierId}
              onChange={(c) => {
                setSupplierId(c?.id ?? '');
                setSupplierName(c?.name ?? '');
                setDirty(true);
              }}
            />

            <div>
              <label htmlFor="bill-sup-no" className="block text-xs font-medium text-[#0F172A] mb-1">
                Supplier Bill / EFD Number <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="bill-sup-no"
                type="text"
                disabled={isLocked}
                value={supplierBillNumber}
                onChange={(e) => {
                  setSupplierBillNumber(e.target.value);
                  setDirty(true);
                }}
                placeholder="e.g., EFD-TWI-26021"
                className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50"
              />
              {duplicateBill && (
                <div className="mt-1.5 p-2 rounded bg-[#FEF3C7] border border-amber-200 flex items-start gap-1.5 text-xs text-[#B45309]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Possible duplicate: {duplicateBill.number} already uses reference "{duplicateBill.supplierBillNumber}".
                  </span>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="bill-currency" className="block text-xs font-medium text-[#0F172A] mb-1">
                Currency
              </label>
              <select
                id="bill-currency"
                disabled={isLocked}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="TZS">TZS</option>
                <option value="USD">USD</option>
              </select>
            </div>

            <div className="sm:col-span-2">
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
            </div>

            <DatePicker
              id="bill-issue"
              label="Bill Date"
              required
              disabled={isLocked}
              value={issueDate}
              onChange={(v) => {
                setIssueDate(v);
                setDirty(true);
              }}
            />

            <DatePicker
              id="bill-due"
              label="Due Date"
              required
              disabled={isLocked}
              value={dueDate}
              onChange={(v) => {
                setDueDate(v);
                setDirty(true);
              }}
            />
          </div>

          <LineItemsEditor
            items={lineItems}
            currency={currency}
            readOnly={isLocked}
            onChange={(next) => {
              setLineItems(next);
              setDirty(true);
            }}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="card-surface p-4 space-y-3">
              <div>
                <label htmlFor="bill-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Delivery / GRN Notes
                </label>
                <textarea
                  id="bill-notes"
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
              <div>
                <label htmlFor="bill-terms" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Payment Terms
                </label>
                <textarea
                  id="bill-terms"
                  rows={2}
                  disabled={isLocked}
                  value={terms}
                  onChange={(e) => {
                    setTerms(e.target.value);
                    setDirty(true);
                  }}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
            </div>

            <TotalsBox
              subtotal={subtotal}
              vatTotal={vatTotal}
              total={total}
              paidAmount={paidAmount}
              balanceDue={balanceDue}
              currency={currency}
            />
          </div>
        </div>

        <div className="space-y-4">
          <StatusTimeline events={existing?.timeline ?? []} />
        </div>
      </div>

      <ConfirmDialog
        open={confirmPostOpen}
        title="Post supplier bill?"
        description="Posting updates Accounts Payable, Project Direct Costs, and Input VAT (18%)."
        confirmLabel="Post Bill"
        loading={saving}
        onConfirm={() => handleSave(true)}
        onCancel={() => setConfirmPostOpen(false)}
      />

      <ReasonDialog
        open={voidOpen}
        title="Cancel supplier bill"
        description="Cancelling removes this bill from supplier payables."
        loading={saving}
        onConfirm={handleVoid}
        onCancel={() => setVoidOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft supplier bill?"
        description="This permanently deletes the draft bill and cannot be undone."
        confirmLabel="Delete Draft"
        tone="danger"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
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
