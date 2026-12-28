import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Download, Paperclip, Printer, Trash2 } from 'lucide-react';
import { deleteAttachment, getAttachmentDownloadUrl, listEntityAttachments } from '../../api/attachments';
import { deleteInvoice, getInvoice, saveInvoice, voidInvoice } from '../../api/sales';
import { openDocumentPdf } from '../../api/exports';
import { isModuleMocked } from '../../api/client';
import type { AttachmentItem, Invoice, LineItem } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentDropzone } from '../../components/AttachmentDropzone';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { useAttachmentActions } from '../../components/useAttachmentActions';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ContactPicker } from '../../components/ContactPicker';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { createEmptyLineItem, LineItemsEditor } from '../../components/LineItemsEditor';
import { PageHeader } from '../../components/PageHeader';
import { InvoicePrintSheet } from './InvoicePrintSheet';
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

export function InvoiceEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => getInvoice(id!),
    enabled: !isNew && !!id,
  });

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [issueDate, setIssueDate] = useState(TODAY_ISO);
  const [dueDate, setDueDate] = useState('2027-01-03');
  const [currency, setCurrency] = useState('TZS');
  const [lineItems, setLineItems] = useState<LineItem[]>([createEmptyLineItem()]);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('Payment due within 30 days via EFT/TISS.');
  const [attachmentInvoice, setAttachmentInvoice] = useState<AttachmentItem | null>(null);
  const [attachmentEfd, setAttachmentEfd] = useState<AttachmentItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [confirmPostOpen, setConfirmPostOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);

  const { data: serverAttachments = [] } = useQuery({
    queryKey: ['attachments', 'invoice', id],
    queryFn: () => listEntityAttachments('invoice', id!),
    enabled: !isNew && !!id && !isModuleMocked('invoices'),
  });
  const attActions = useAttachmentActions('invoice', isNew ? undefined : id);

  useEffect(() => {
    if (existing) {
      setClientId(existing.clientId);
      setClientName(existing.clientName);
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
      setAttachmentInvoice(existing.attachments[0] ?? null);
      setDirty(false);
    }
  }, [existing]);

  useEffect(() => {
    if (!existing || serverAttachments.length === 0) return;
    setAttachmentInvoice((prev) =>
      prev ?? serverAttachments.find((a) => a.category !== 'efd') ?? null
    );
    setAttachmentEfd((prev) => prev ?? serverAttachments.find((a) => a.category === 'efd') ?? null);
    for (const item of serverAttachments) {
      if (!item.mimeType.startsWith('image/')) continue;
      getAttachmentDownloadUrl(item.id)
        .then((url) => {
          setAttachmentInvoice((prev) => (prev?.id === item.id ? { ...prev, previewUrl: url } : prev));
          setAttachmentEfd((prev) => (prev?.id === item.id ? { ...prev, previewUrl: url } : prev));
        })
        .catch(() => undefined);
    }
  }, [existing, serverAttachments]);

  const slotChange =
    (category: 'invoice' | 'efd', prev: AttachmentItem | null, setItem: (a: AttachmentItem | null) => void) =>
    (a: AttachmentItem | null) => {
      if (prev && !prev.file && a?.file) {
        void deleteAttachment(prev.id).catch(() => undefined);
      }
      setItem(a ? { ...a, category: a.category ?? category } : null);
      setDirty(true);
    };

  const subtotal = useMemo(() => sumMoney(lineItems.map((l) => l.lineSubtotal)), [lineItems]);
  const vatTotal = useMemo(() => sumMoney(lineItems.map((l) => l.vatAmount)), [lineItems]);
  const total = useMemo(() => sumMoney(lineItems.map((l) => l.lineTotal)), [lineItems]);
  const paidAmount = existing?.paidAmount ?? '0.00';
  const balanceDue = existing?.status === 'void' ? '0.00' : subMoney(total, paidAmount);

  const isLocked = existing !== undefined && existing.status !== 'draft';

  const handleSave = async (postNow: boolean) => {
    setFormError(null);
    if (!clientId) {
      setFormError(new Error('Please select a client before saving.'));
      return;
    }
    if (!projectId) {
      setFormError(new Error('Please select a project.'));
      return;
    }
    setSaving(true);
    try {
      const saved: Invoice = await saveInvoice(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        clientId,
        clientName,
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
        attachments: [attachmentInvoice, attachmentEfd].filter(
          (a): a is AttachmentItem => a !== null
        ),
        postNow,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      await qc.invalidateQueries({ queryKey: ['invoice', saved.id] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({
        title: postNow ? 'Invoice posted to ledger' : 'Invoice draft saved',
        message: saved.number,
        variant: 'success',
      });
      if (isNew) {
        deferredNavigate(`/sales/invoices/${saved.id}`, { replace: true });
      }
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
      await voidInvoice(existing.id, reason);
      await qc.invalidateQueries({ queryKey: ['invoice', existing.id] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      pushToast({ title: 'Invoice cancelled', message: existing.number, variant: 'info' });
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
      await deleteInvoice(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.removeQueries({ queryKey: ['invoice', existing.id] });
      pushToast({ title: 'Invoice draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/sales/invoices', { replace: true });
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
      <InvoicePrintSheet
        number={existing?.number ?? 'DRAFT'}
        issueDate={issueDate}
        dueDate={dueDate}
        currency={currency}
        clientId={clientId}
        clientName={clientName}
        projectName={projectName}
        siteName={siteName}
        lineItems={lineItems}
        subtotal={subtotal}
        vatTotal={vatTotal}
        total={total}
        paidAmount={paidAmount}
        balanceDue={balanceDue}
        notes={notes}
        terms={terms}
      />

      <div className="no-print">
      <PageHeader
        title={isNew ? 'New Invoice' : `Invoice ${existing?.number ?? ''}`}
        subtitle={existing ? `${existing.clientName} · ${existing.projectName}` : 'Issue a construction tax invoice with 18% VAT'}
        backTo="/sales/invoices"
        backLabel="Back to Invoices"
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
                if (existing && !isModuleMocked('invoices')) {
                  openDocumentPdf(`/api/v1/invoices/${existing.id}/pdf`).catch(() =>
                    pushToast({ title: 'PDF unavailable', message: 'Could not fetch the PDF from the server.', variant: 'error' })
                  );
                } else {
                  pushToast({ title: 'PDF download prepared', message: `${existing?.number ?? 'Invoice'}.pdf`, variant: 'info' });
                  window.print();
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Download className="w-4 h-4" />
              Download PDF
            </button>
            {existing && (
              <button
                type="button"
                onClick={() => setDocsOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Paperclip className="w-4 h-4" />
                Documents
                {serverAttachments.length > 0 ? ` (${serverAttachments.length})` : ''}
              </button>
            )}
            {existing && Number(existing.balanceDue) > 0 && existing.status !== 'draft' && existing.status !== 'void' && can('post_document') && (
              <button
                type="button"
                onClick={() => navigate(`/sales/payments/new?clientId=${existing.clientId}`)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0E9F8E] bg-white border border-[#0E9F8E] hover:bg-teal-50 rounded-[6px]"
              >
                <CreditCard className="w-4 h-4" />
                Record Payment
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
              Post Invoice
            </button>
          ) : undefined
        }
      />

      </div>

      {formError ? <div className="no-print"><ErrorBanner error={formError} className="mb-4" /></div> : null}

      <div className="no-print grid grid-cols-1 lg:grid-cols-4 gap-5">
        <div className="lg:col-span-3 space-y-5">
          <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2 lg:col-span-1">
              <ContactPicker
                id="inv-client"
                label="Client"
                type="client"
                required
                disabled={isLocked}
                value={clientId}
                onChange={(c) => {
                  setClientId(c?.id ?? '');
                  setClientName(c?.name ?? '');
                  setDirty(true);
                }}
              />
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
              id="inv-issue"
              label="Issue Date"
              required
              disabled={isLocked}
              value={issueDate}
              onChange={(v) => {
                setIssueDate(v);
                setDirty(true);
              }}
            />

            <DatePicker
              id="inv-due"
              label="Due Date"
              required
              disabled={isLocked}
              value={dueDate}
              onChange={(v) => {
                setDueDate(v);
                setDirty(true);
              }}
            />

            <div>
              <label htmlFor="inv-currency" className="block text-xs font-medium text-[#0F172A] mb-1">
                Currency
              </label>
              <select
                id="inv-currency"
                disabled={isLocked}
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  setDirty(true);
                }}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="TZS">TZS — Tanzanian Shilling</option>
                <option value="USD">USD — US Dollar</option>
              </select>
            </div>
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
                <label htmlFor="inv-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Notes
                </label>
                <textarea
                  id="inv-notes"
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
                <label htmlFor="inv-terms" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Terms & Conditions
                </label>
                <textarea
                  id="inv-terms"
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
              <div className="no-print grid grid-cols-1 sm:grid-cols-2 gap-4">
                <AttachmentDropzone
                  label="Invoice"
                  value={attachmentInvoice}
                  readOnly={isLocked}
                  onPreviewItem={attActions.setPreview}
                  onRemoveItem={attActions.removeItem}
                  onChange={slotChange('invoice', attachmentInvoice, setAttachmentInvoice)}
                />
                <AttachmentDropzone
                  label="EFD"
                  value={attachmentEfd}
                  readOnly={isLocked}
                  helperText="Electronic Fiscal Device receipt"
                  onPreviewItem={attActions.setPreview}
                  onRemoveItem={attActions.removeItem}
                  onChange={slotChange('efd', attachmentEfd, setAttachmentEfd)}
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
        title="Post invoice to ledger?"
        description="Posting updates Accounts Receivable, Sales Revenue, and 18% VAT Output Control."
        confirmLabel="Post Invoice"
        loading={saving}
        onConfirm={() => handleSave(true)}
        onCancel={() => setConfirmPostOpen(false)}
      />

      <ReasonDialog
        open={voidOpen}
        title="Cancel invoice"
        description="Cancelling reverses this invoice balance from client receivables."
        loading={saving}
        onConfirm={handleVoid}
        onCancel={() => setVoidOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft invoice?"
        description="This permanently removes this unposted draft invoice."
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

      {existing ? (
        <EntityAttachmentsDialog
          open={docsOpen}
          onClose={() => setDocsOpen(false)}
          entityType="invoice"
          entityId={existing.id}
          title={`Documents — ${existing.number}`}
        />
      ) : null}
    </div>
  );
}
