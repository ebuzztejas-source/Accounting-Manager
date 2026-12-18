import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Eye, FileUp, Trash2 } from 'lucide-react';
import {
  deleteAttachment,
  listCompanyDocuments,
  updateVaultDocument,
  uploadCompanyDocument,
  type CompanyDocument,
} from '../../api/attachments';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';

/** Suggested certificate types — not exhaustive; users can add their own. */
export const SUGGESTED_CERTIFICATES = [
  'Certificate of Incorporation',
  'TIN Certificate',
  'VRN Certificate',
  'Business License',
  'OSA Certificate',
  'Tax Clearance Certificate',
  'CRB Certificate',
  'Memorandum & Articles of Association',
] as const;

function FilePickerButton({
  label,
  disabled,
  onFile,
}: {
  label: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,image/jpeg,image/png,image/webp,image/heic"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="h-8 px-3 text-xs font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] hover:bg-[#EFF6FF] rounded-[6px] disabled:opacity-50"
      >
        {label}
      </button>
    </>
  );
}

export function CompanySetupPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [customName, setCustomName] = useState('');
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [previewDoc, setPreviewDoc] = useState<CompanyDocument | null>(null);

  const docsQuery = useQuery({
    queryKey: ['company-documents', companyId],
    queryFn: () => listCompanyDocuments(companyId || ''),
    enabled: !!companyId,
  });
  const docs = docsQuery.data ?? [];

  const docsByCategory = useMemo(() => {
    const map = new Map<string, CompanyDocument[]>();
    for (const d of docs) {
      const key = d.category ?? 'Other';
      map.set(key, [...(map.get(key) ?? []), d]);
    }
    return map;
  }, [docs]);

  const uploadedCount = useMemo(
    () => SUGGESTED_CERTIFICATES.filter((c) => (docsByCategory.get(c)?.length ?? 0) > 0).length,
    [docsByCategory],
  );

  const uploadMutation = useMutation({
    mutationFn: (input: { file: File; category: string }) =>
      uploadCompanyDocument(companyId || '', input.file, input.category),
    onSuccess: (doc) => {
      pushToast({ title: 'Uploaded', message: `${doc.category ?? ''}: ${doc.fileName}`, variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
    },
    onError: (err) => setError(err),
    onSettled: () => setUploadingKey(null),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      pushToast({ title: 'Document deleted', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
    },
    onError: (err) => setError(err),
  });

  const upload = (category: string, file: File) => {
    setError(null);
    setUploadingKey(category);
    uploadMutation.mutate({ file, category });
  };

  const handleCustomUpload = () => {
    const name = customName.trim();
    if (!name) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,image/jpeg,image/png,image/webp,image/heic';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) upload(name, f);
    };
    input.click();
  };

  const canUpload = can('create_document');

  return (
    <div className="max-w-3xl mx-auto">
      <PageHeader
        title="Company Certificates"
        subtitle="Upload your company's registration certificates and legal documents. At least one upload is required to continue."
      />

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      <div className="card-surface p-5 mb-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-[#0F172A]">Suggested certificates</h2>
          <span className="text-xs text-[#64748B] tabular-nums">
            {uploadedCount} of {SUGGESTED_CERTIFICATES.length} uploaded
          </span>
        </div>
        {docsQuery.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E8F0]">
            {SUGGESTED_CERTIFICATES.map((cert) => {
              const uploaded = docsByCategory.get(cert) ?? [];
              const busy = uploadingKey === cert;
              return (
                <li key={cert} className="py-2.5 flex items-center gap-3">
                  {uploaded.length > 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                  ) : (
                    <span className="w-4 h-4 rounded-full border border-[#CBD5E1] shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-[#0F172A] truncate">{cert}</div>
                    {uploaded.length > 0 ? (
                      <div className="text-xs text-[#64748B] truncate">
                        {uploaded.map((d) => d.fileName).join(', ')}
                      </div>
                    ) : (
                      <div className="text-xs text-[#94A3B8]">Not uploaded</div>
                    )}
                  </div>
                  {canUpload ? (
                    <FilePickerButton
                      label={busy ? 'Uploading…' : uploaded.length > 0 ? 'Add another' : 'Upload'}
                      disabled={uploadMutation.isPending}
                      onFile={(f) => upload(cert, f)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {canUpload ? (
        <div className="card-surface p-5 mb-4">
          <h2 className="text-sm font-semibold text-[#0F172A] mb-1">Add your own document type</h2>
          <p className="text-xs text-[#64748B] mb-3">
            Anything not listed above — e.g. work permits, insurance policies, bank letters.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Document name, e.g. Site Insurance Policy"
              maxLength={60}
              className="flex-1 h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
            <button
              type="button"
              disabled={!customName.trim() || uploadMutation.isPending}
              onClick={handleCustomUpload}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] hover:bg-[#EFF6FF] rounded-[6px] disabled:opacity-50"
            >
              <FileUp className="w-4 h-4" />
              Upload
            </button>
          </div>
        </div>
      ) : null}

      {docs.length > 0 ? (
        <div className="card-surface p-5 mb-4">
          <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Uploaded ({docs.length})</h2>
          <ul className="divide-y divide-[#E2E8F0]">
            {docs.map((d) => (
              <li key={d.id} className="py-2 flex items-center gap-3 text-sm">
                <span className="flex-1 min-w-0 truncate text-[#0F172A]">{d.fileName}</span>
                <span className="text-xs text-[#64748B] whitespace-nowrap">
                  {d.category ?? 'Other'} · {formatDate(d.uploadedAt)}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(d)}
                  className="text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px] p-1"
                  title="Preview"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                {can('edit_document') ? (
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(d.id)}
                    className="text-[#B91C1C] hover:bg-red-50 rounded-[4px] p-1"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-[#64748B]">
          {docs.length === 0
            ? 'Upload at least one certificate to continue.'
            : `${docs.length} document${docs.length === 1 ? '' : 's'} uploaded — you can add more later from this page or Documents.`}
        </p>
        <button
          type="button"
          disabled={docs.length === 0}
          onClick={() => navigate('/')}
          className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
        >
          Continue to dashboard
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <AttachmentPreviewDialog
        attachment={
          previewDoc
            ? {
                id: previewDoc.id,
                fileName: previewDoc.title ?? previewDoc.fileName,
                mimeType: previewDoc.mimeType,
                sizeBytes: previewDoc.sizeBytes,
                uploadedAt: previewDoc.uploadedAt,
                previewUrl: '',
              }
            : null
        }
        onClose={() => setPreviewDoc(null)}
        onRename={
          can('edit_document') && previewDoc
            ? async (newName) => {
                await updateVaultDocument(previewDoc.id, { title: newName });
                void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
                void qc.invalidateQueries({ queryKey: ['vault-documents'] });
                pushToast({ title: 'Document renamed', variant: 'success' });
              }
            : undefined
        }
        onDelete={
          can('edit_document') && previewDoc
            ? async () => {
                await deleteAttachment(previewDoc.id);
                setPreviewDoc(null);
                void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
                void qc.invalidateQueries({ queryKey: ['vault-documents'] });
                pushToast({ title: 'Document deleted', variant: 'success' });
              }
            : undefined
        }
      />
    </div>
  );
}
