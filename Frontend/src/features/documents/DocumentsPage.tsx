import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  FileText,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Trash2,
} from 'lucide-react';
import {
  deleteAttachment,
  getAttachmentDownloadUrl,
  listCompanyDocuments,
  uploadCompanyDocument,
  type CompanyDocument,
} from '../../api/attachments';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';

export const DOCUMENT_CATEGORIES = [
  'Title Deed',
  'Valuation Report',
  'Tax Certificate',
  'Contract / Agreement',
  'Business License',
  'Insurance',
  'Other',
] as const;

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function DocIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType === 'application/pdf') return <FileText className={className} />;
  if (mimeType.startsWith('image/')) return <ImageIcon className={className} />;
  return <FolderOpen className={className} />;
}

export function DocumentsPage() {
  const { companyId, can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [category, setCategory] = useState<string>(DOCUMENT_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [q, setQ] = useState('');
  const [error, setError] = useState<unknown>(null);

  const docsQuery = useQuery({
    queryKey: ['company-documents', companyId],
    queryFn: () => listCompanyDocuments(companyId || ''),
    enabled: !!companyId,
  });
  const docs = docsQuery.data ?? [];

  const uploadMutation = useMutation({
    mutationFn: (input: { file: File; category: string }) =>
      uploadCompanyDocument(companyId || '', input.file, input.category),
    onSuccess: (doc) => {
      pushToast({ title: 'Document uploaded', message: doc.fileName, variant: 'success' });
      setPendingFile(null);
      setCustomCategory('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
    },
    onError: (err) => setError(err),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      pushToast({ title: 'Document deleted', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
    },
    onError: (err) => setError(err),
  });

  const categories = useMemo(
    () => [...new Set(docs.map((d) => d.category).filter((c): c is string => !!c))],
    [docs],
  );

  const effectiveCategory =
    category === 'Other' && customCategory.trim() ? customCategory.trim() : category;
  const needsCustomCategory = category === 'Other' && !customCategory.trim();

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return docs.filter((d) => {
      if (filter !== 'all' && (d.category ?? 'Other') !== filter) return false;
      if (term && !d.fileName.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [docs, filter, q]);

  const handleDownload = async (doc: CompanyDocument) => {
    try {
      const url = await getAttachmentDownloadUrl(doc.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err);
    }
  };

  const handleDelete = (doc: CompanyDocument) => {
    if (!window.confirm(`Delete "${doc.fileName}"? This cannot be undone.`)) return;
    deleteMutation.mutate(doc.id);
  };

  return (
    <div>
      <PageHeader
        title="Company Documents"
        subtitle="Vault for scanned company records — title deeds, valuation reports, tax certificates, contracts and licences"
      />

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
        {can('create_document') ? (
          <div className="card-surface p-5 lg:col-span-1">
            <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Upload Document</h2>
            <div className="space-y-3">
              <div>
                <label htmlFor="doc-category" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Category
                </label>
                <select
                  id="doc-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                >
                  {DOCUMENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {category === 'Other' ? (
                  <input
                    type="text"
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="Enter category / title, e.g. AGM Minutes"
                    maxLength={60}
                    className="mt-1.5 w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                  />
                ) : null}
              </div>
              <div>
                <label htmlFor="doc-file" className="block text-xs font-medium text-[#0F172A] mb-1">
                  File <span className="text-[#64748B] font-normal">(PDF, JPG, PNG, WebP, HEIC — max 10 MB)</span>
                </label>
                <input
                  id="doc-file"
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp,image/heic"
                  onChange={(e) => setPendingFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-[#64748B] file:mr-3 file:h-8 file:px-3 file:text-xs file:font-medium file:text-[#0F172A] file:bg-white file:border file:border-[#E2E8F0] file:rounded-[6px] hover:file:bg-slate-50"
                />
                {pendingFile ? (
                  <div className="mt-1.5 text-xs text-[#0F172A] truncate">{pendingFile.name} · {formatSize(pendingFile.size)}</div>
                ) : null}
              </div>
              <button
                type="button"
                disabled={!pendingFile || uploadMutation.isPending || needsCustomCategory}
                onClick={() => pendingFile && uploadMutation.mutate({ file: pendingFile, category: effectiveCategory })}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
              >
                <FileUp className="w-4 h-4" />
                {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
              </button>
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                Tip: name the file meaningfully before uploading, e.g. <span className="font-mono">title-deed-plot-123.pdf</span>.
              </p>
            </div>
          </div>
        ) : null}

        <div className={`card-surface overflow-hidden ${can('create_document') ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search documents…"
                className="w-full h-8 pl-8 pr-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-8 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="all">All categories</option>
              {[...new Set([...DOCUMENT_CATEGORIES, ...categories])].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {docsQuery.isLoading ? (
            <div className="p-4 space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : visible.length === 0 ? (
            <div className="p-8 text-center">
              <FolderOpen className="w-8 h-8 text-[#CBD5E1] mx-auto mb-2" />
              <div className="text-sm font-medium text-[#0F172A]">No documents yet</div>
              <div className="text-xs text-[#64748B] mt-1">
                {docs.length === 0
                  ? 'Upload title deeds, valuation reports and other company records to keep them safe here.'
                  : 'No documents match your filters.'}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                  <tr>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Document</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Category</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Type</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Size</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Uploaded</th>
                    <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {visible.map((doc) => (
                    <tr key={doc.id} className="h-[44px] hover:bg-[#F1F5F9]">
                      <td className="px-3.5 py-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center shrink-0">
                            <DocIcon mimeType={doc.mimeType} className="w-3.5 h-3.5" />
                          </span>
                          <span className="font-medium text-[#0F172A] truncate max-w-[280px]" title={doc.fileName}>
                            {doc.fileName}
                          </span>
                        </div>
                      </td>
                      <td className="px-3.5 py-2">
                        <span className="text-xs font-medium text-[#0F172A] bg-slate-100 border border-[#E2E8F0] px-2 py-0.5 rounded">
                          {doc.category ?? 'Other'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2 text-xs text-[#64748B] whitespace-nowrap">
                        {doc.mimeType === 'application/pdf' ? 'PDF' : doc.mimeType.startsWith('image/') ? 'Image' : doc.mimeType}
                      </td>
                      <td className="px-3.5 py-2 text-xs text-[#64748B] tabular-nums whitespace-nowrap">{formatSize(doc.sizeBytes)}</td>
                      <td className="px-3.5 py-2 text-xs text-[#64748B] tabular-nums whitespace-nowrap">{formatDate(doc.uploadedAt)}</td>
                      <td className="px-3.5 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDownload(doc)}
                            className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                          {can('edit_document') ? (
                            <button
                              type="button"
                              onClick={() => handleDelete(doc)}
                              className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 rounded-[4px]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
