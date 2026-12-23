import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Download, Printer, Trash2 } from 'lucide-react';
import { getAttachmentDownloadUrl, listEntityAttachments } from '../../api/attachments';
import { convertQuotationToInvoice, deleteQuotation, getQuotation, saveQuotation, voidQuotation } from '../../api/sales';
import { openDocumentPdf } from '../../api/exports';
import { isModuleMocked } from '../../api/client';
import type { AttachmentItem, LineItem, Quotation } from '../../api/types';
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
import { sumMoney } from '../../lib/money';

export function QuotationEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['quotation', id],
    queryFn: () => getQuotation(id!),
    enabled: !isNew && !!id,
  });

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [issueDate, setIssueDate] = useState(TODAY_ISO);
  const [validUntil, setValidUntil] = useState('2027-01-03');
  const [currency, setCurrency] = useState('TZS');
  const [lineItems, setLineItems] = useState<LineItem[]>([createEmptyLineItem()]);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('Valid for 30 days. Prices include 18% VAT where applicable.');
  const [attachment, setAttachment] = useState<AttachmentItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [confirmPostOpen, setConfirmPostOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  const { data: serverAttachments = [] } = useQuery({
    queryKey: ['attachments', 'quotation', id],
    queryFn: () => listEntityAttachments('quotation', id!),
    enabled: !isNew && !!id && !isModuleMocked('quotations'),
  });
  const attActions = useAttachmentActions('quotation', isNew ? undefined : id);

  useEffect(() => {
    if (existing) {
      setClientId(existing.clientId);
      setClientName(existing.clientName);
      setProjectId(existing.projectId);
      setProjectName(existing.projectName);
      setSiteId(existing.siteId ?? '');
      setSiteName(existing.siteName ?? '');
      setIssueDate(existing.issueDate);
      setValidUntil(existing.validUntil);
      setCurrency(existing.currency);
      setLineItems(existing.lineItems.length > 0 ? existing.lineItems : [createEmptyLineItem()]);
      setNotes(existing.notes);
      setTerms(existing.terms);
      setAttachment(existing.attachments[0] ?? null);
      setDirty(false);
    }
  }, [existing]);

  useEffect(() => {
    if (!existing || attachment || dirty || serverAttachments.length === 0) return;
    const first = serverAttachments[0];
    setAttachment(first);
    if (first.mimeType.startsWith('image/')) {
      getAttachmentDownloadUrl(first.id)
        .then((url) => setAttachment((prev) => (prev?.id === first.id ? { ...prev, previewUrl: url } : prev)))
        .catch(() => undefined);
    }
  }, [existing, attachment, dirty, serverAttachments]);

  const subtotal = useMemo(() => sumMoney(lineItems.map((l) => l.lineSubtotal)), [lineItems]);
  const vatTotal = useMemo(() => sumMoney(lineItems.map((l) => l.vatAmount)), [lineItems]);
  const total = useMemo(() => sumMoney(lineItems.map((l) => l.lineTotal)), [lineItems]);

  const isLocked = existing?.status === 'void' || existing?.status === 'posted';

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
      const saved: Quotation = await saveQuotation(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        clientId,
        clientName,
        projectId,
        projectName,
        siteId: siteId || undefined,
        siteName: siteName || undefined,
        issueDate,
        validUntil,
        currency,
        lineItems,
        notes,
        terms,
        attachments: attachment ? [attachment] : [],
        postNow,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['quotations'] });
      await qc.invalidateQueries({ queryKey: ['quotation', saved.id] });
      pushToast({
        title: postNow ? 'Quotation posted' : 'Quotation draft saved',
        message: saved.number,
        variant: 'success',
      });
      if (isNew) {
        deferredNavigate(`/sales/quotations/${saved.id}`, { replace: true });
      }
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmPostOpen(false);
    }
  };

  const handleConvert = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      const inv = await convertQuotationToInvoice(existing.id);
      await qc.invalidateQueries({ queryKey: ['quotations'] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      pushToast({ title: 'Converted to invoice', message: inv.number, variant: 'success' });
      navigate(`/sales/invoices/${inv.id}`);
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
      await deleteQuotation(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['quotations'] });
      qc.removeQueries({ queryKey: ['quotation', existing.id] });
      pushToast({ title: 'Quotation draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/sales/quotations', { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmDeleteOpen(false);
    }
  };

  const handleVoid = async (reason: string) => {
    if (!existing) return;
    setSaving(true);
    try {
      await voidQuotation(existing.id, reason);
      await qc.invalidateQueries({ queryKey: ['quotation', existing.id] });
      await qc.invalidateQueries({ queryKey: ['quotations'] });
      pushToast({ title: 'Quotation cancelled', message: existing.number, variant: 'info' });
      setVoidOpen(false);
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  if (!isNew && isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }

  if (!isNew && error) {
    return <ErrorBanner error={error} onRetry={() => refetch()} />;
  }

  return (
    <div className="print-container">
      <UnsavedChangesGuard isDirty={dirty} />
      <PrintLetterhead documentTitle={existing ? `QUOTATION ${existing.number}` : 'QUOTATION'} />

      <PageHeader
        title={isNew ? 'New Quotation' : `Quotation ${existing?.number ?? ''}`}
        subtitle={existing ? `${existing.clientName} · ${existing.projectName}` : 'Prepare a construction quotation with 18% VAT'}
        backTo="/sales/quotations"
        backLabel="Back to Quotations"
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
                if (existing && !isModuleMocked('quotations')) {
                  openDocumentPdf(`/api/v1/quotations/${existing.id}/pdf`).catch(() =>
                    pushToast({ title: 'PDF unavailable', message: 'Could not fetch the PDF from the server.', variant: 'error' })
                  );
                } else {
                  pushToast({ title: 'PDF download prepared', message: `${existing?.number ?? 'Quotation'}.pdf`, variant: 'info' });
                  window.print();
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Download className="w-4 h-4" />
              Download PDF
            </button>
            {existing && existing.status === 'posted' && !existing.convertedInvoiceId && can('post_document') && (
              <button
                type="button"
                disabled={saving}
                onClick={handleConvert}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0E9F8E] bg-white border border-[#0E9F8E] hover:bg-teal-50 rounded-[6px]"
              >
                <ArrowRightLeft className="w-4 h-4" />
                Convert to Invoice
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
            {existing && existing.status === 'posted' && !existing.convertedInvoiceId && can('void_document') && (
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
              Post Quotation
            </button>
          ) : undefined
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        <div className="lg:col-span-3 space-y-5">
          <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2 lg:col-span-1">
              <ContactPicker
                id="qtn-client"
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
              id="qtn-issue"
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
              id="qtn-valid"
              label="Valid Until"
              required
              disabled={isLocked}
              value={validUntil}
              onChange={(v) => {
                setValidUntil(v);
                setDirty(true);
              }}
            />

            <div>
              <label htmlFor="qtn-currency" className="block text-xs font-medium text-[#0F172A] mb-1">
                Currency
              </label>
              <select
                id="qtn-currency"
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
                <label htmlFor="qtn-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Notes
                </label>
                <textarea
                  id="qtn-notes"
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
                <label htmlFor="qtn-terms" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Terms & Conditions
                </label>
                <textarea
                  id="qtn-terms"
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
              <div className="no-print">
                <AttachmentDropzone
                  label="Attachments (BOQ / Drawings)"
                  value={attachment}
                  readOnly={isLocked}
                  onPreviewItem={attActions.setPreview}
                  onRemoveItem={attActions.removeItem}
                  onChange={(a) => {
                    setAttachment(a);
                    setDirty(true);
                  }}
                />
              </div>
            </div>

            <TotalsBox subtotal={subtotal} vatTotal={vatTotal} total={total} currency={currency} />
          </div>
        </div>

        <div className="space-y-4">
          <StatusTimeline events={existing?.timeline ?? []} />
        </div>
      </div>

      <ConfirmDialog
        open={confirmPostOpen}
        title="Post quotation?"
        description="Posting locks the quotation line items and marks it ready to send to the client."
        confirmLabel="Post Quotation"
        loading={saving}
        onConfirm={() => handleSave(true)}
        onCancel={() => setConfirmPostOpen(false)}
      />

      <ReasonDialog
        open={voidOpen}
        title="Cancel quotation"
        description="Cancelling marks this quotation invalid and records an audit trail entry."
        loading={saving}
        onConfirm={handleVoid}
        onCancel={() => setVoidOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete draft quotation?"
        description="This permanently deletes the draft quotation and cannot be undone."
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
