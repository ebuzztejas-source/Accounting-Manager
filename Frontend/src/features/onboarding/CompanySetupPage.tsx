import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import {
  createDocumentFolder,
  deleteAttachment,
  deleteDocumentFolder,
  getAttachmentDownloadUrl,
  listCompanyDocuments,
  listDocumentFolders,
  updateDocumentFolder,
  updateVaultDocument,
  uploadVaultDocument,
  type CompanyDocument,
  type DocumentFolder,
} from '../../api/attachments';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { docDisplayName, formatSize } from '../documents/DocumentsPage';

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

  // ---------- certificate vault explorer (folder structure like Documents) ----------
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folderQ, setFolderQ] = useState('');

  const docsQuery = useQuery({
    queryKey: ['company-documents', companyId],
    queryFn: () => listCompanyDocuments(companyId || ''),
    enabled: !!companyId,
  });
  const docs = docsQuery.data ?? [];

  const foldersQuery = useQuery({
    queryKey: ['document-folders'],
    queryFn: () => listDocumentFolders(),
    enabled: !!companyId,
  });
  // Certificate folders only — vault folders belong to the Documents explorer.
  const folders = useMemo(
    () =>
      (foldersQuery.data ?? []).filter(
        (f) => (f.docKind ?? 'vault') === 'certificate' && !f.projectId,
      ),
    [foldersQuery.data],
  );

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const currentFolder = currentFolderId ? (folderById.get(currentFolderId) ?? null) : null;

  const ancestors = useMemo(() => {
    const chain: DocumentFolder[] = [];
    let cur = currentFolder;
    while (cur?.parentId) {
      const parent = folderById.get(cur.parentId);
      if (!parent || chain.some((f) => f.id === parent.id)) break;
      chain.unshift(parent);
      cur = parent;
    }
    return chain;
  }, [currentFolder, folderById]);

  const childFolders = useMemo(
    () => folders.filter((f) => (f.parentId ?? null) === currentFolderId),
    [folders, currentFolderId],
  );

  const docsInFolder = useMemo(
    () => docs.filter((d) => (d.folderId ?? null) === currentFolderId),
    [docs, currentFolderId],
  );

  const folderTotals = useMemo(() => {
    const totals = new Map<string, number>();
    const direct = new Map<string, number>();
    for (const d of docs) {
      if (d.folderId) direct.set(d.folderId, (direct.get(d.folderId) ?? 0) + 1);
    }
    const kids = new Map<string | null, DocumentFolder[]>();
    for (const f of folders) {
      const key = f.parentId ?? null;
      kids.set(key, [...(kids.get(key) ?? []), f]);
    }
    const calc = (id: string): number => {
      const cached = totals.get(id);
      if (cached !== undefined) return cached;
      let total = direct.get(id) ?? 0;
      for (const child of kids.get(id) ?? []) total += calc(child.id);
      totals.set(id, total);
      return total;
    };
    for (const f of folders) calc(f.id);
    return totals;
  }, [docs, folders]);

  const searching = folderQ.trim().length > 0;
  const searchResults = useMemo(() => {
    if (!searching) return [];
    const term = folderQ.trim().toLowerCase();
    return docs.filter(
      (d) =>
        docDisplayName(d).toLowerCase().includes(term) ||
        d.fileName.toLowerCase().includes(term) ||
        (d.category ?? '').toLowerCase().includes(term),
    );
  }, [docs, folderQ, searching]);

  const visibleDocs = searching ? searchResults : docsInFolder;

  const explorerInvalidate = () => {
    void qc.invalidateQueries({ queryKey: ['company-documents', companyId] });
    void qc.invalidateQueries({ queryKey: ['vault-documents'] });
    void qc.invalidateQueries({ queryKey: ['document-folders'] });
  };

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
      uploadVaultDocument(input.file, {
        entityType: 'company',
        entityId: companyId || '',
        category: input.category,
        docKind: 'certificate',
        folderId: currentFolderId,
      }),
    onSuccess: (doc) => {
      pushToast({ title: 'Uploaded', message: `${doc.category ?? ''}: ${doc.fileName}`, variant: 'success' });
      explorerInvalidate();
    },
    onError: (err) => setError(err),
    onSettled: () => setUploadingKey(null),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      pushToast({ title: 'Document deleted', variant: 'success' });
      explorerInvalidate();
    },
    onError: (err) => setError(err),
  });

  const moveDocMutation = useMutation({
    mutationFn: (input: { id: string; folderId: string | null }) =>
      updateVaultDocument(input.id, { folderId: input.folderId }),
    onSuccess: () => explorerInvalidate(),
    onError: (err) => setError(err),
  });

  const createFolderMutation = useMutation({
    mutationFn: (name: string) =>
      createDocumentFolder({ name, parentId: currentFolderId, projectId: null, docKind: 'certificate' }),
    onSuccess: (folder) => {
      pushToast({ title: 'Folder created', message: folder.name, variant: 'success' });
      explorerInvalidate();
      setCurrentFolderId(folder.id);
    },
    onError: (err) => setError(err),
  });

  const renameFolderMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      updateDocumentFolder(input.id, { name: input.name }),
    onSuccess: () => explorerInvalidate(),
    onError: (err) => setError(err),
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (id: string) => deleteDocumentFolder(id),
    onSuccess: () => {
      pushToast({ title: 'Folder deleted', variant: 'success' });
      explorerInvalidate();
    },
    onError: (err) => setError(err),
  });

  const handleNewFolder = () => {
    const name = window.prompt('Folder name');
    if (name?.trim()) createFolderMutation.mutate(name.trim());
  };

  const handleRenameFolder = (folder: DocumentFolder) => {
    const name = window.prompt('Rename folder', folder.name);
    if (name?.trim() && name.trim() !== folder.name) {
      renameFolderMutation.mutate({ id: folder.id, name: name.trim() });
    }
  };

  const handleDeleteFolder = (folder: DocumentFolder) => {
    if (
      !window.confirm(
        `Delete folder "${folder.name}"? Documents inside will move to the vault root and subfolders will be removed.`,
      )
    ) {
      return;
    }
    if (currentFolderId === folder.id) setCurrentFolderId(folder.parentId);
    deleteFolderMutation.mutate(folder.id);
  };

  const handleDownload = async (doc: CompanyDocument) => {
    try {
      const url = await getAttachmentDownloadUrl(doc.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err);
    }
  };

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
    <div className="max-w-5xl mx-auto">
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

      <div className="card-surface mb-4 overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold text-[#0F172A]">Certificate Vault</h2>
          <nav className="flex items-center gap-1 text-xs min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setCurrentFolderId(null)}
              className={`inline-flex items-center gap-1 font-medium rounded-[4px] px-1.5 py-0.5 ${
                currentFolderId === null ? 'text-[#0F172A]' : 'text-[#1E5AA8] hover:bg-[#EFF6FF]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Certificates
            </button>
            {ancestors.map((f) => (
              <span key={f.id} className="flex items-center gap-1 min-w-0">
                <ChevronRight className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(f.id)}
                  className="font-medium text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px] px-1.5 py-0.5 truncate"
                >
                  {f.name}
                </button>
              </span>
            ))}
            {currentFolder ? (
              <span className="flex items-center gap-1 min-w-0">
                <ChevronRight className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                <span className="font-semibold text-[#0F172A] truncate px-1.5 py-0.5 inline-flex items-center gap-1.5">
                  <Folder className="w-3.5 h-3.5 text-[#1E5AA8]" />
                  {currentFolder.name}
                </span>
              </span>
            ) : null}
          </nav>
          <div className="relative flex-1 min-w-[140px] max-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={folderQ}
              onChange={(e) => setFolderQ(e.target.value)}
              placeholder="Search certificates…"
              className="w-full h-8 pl-8 pr-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          {can('edit_document') ? (
            <button
              type="button"
              onClick={handleNewFolder}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Folder
            </button>
          ) : null}
        </div>

        {docsQuery.isLoading || foldersQuery.isLoading ? (
          <div className="p-4 space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <>
            {!searching && childFolders.length > 0 ? (
              <div className="px-4 pt-4 pb-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {childFolders.map((f) => (
                  <div
                    key={f.id}
                    className="group relative border border-[#E2E8F0] rounded-[6px] bg-white hover:border-[#1E5AA8] p-3 cursor-pointer transition-colors"
                    onClick={() => setCurrentFolderId(f.id)}
                  >
                    <div className="flex items-start gap-2.5">
                      <Folder className="w-7 h-7 text-[#1E5AA8] shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-[#0F172A] truncate">{f.name}</div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">
                          {folderTotals.get(f.id) ?? 0} document{(folderTotals.get(f.id) ?? 0) === 1 ? '' : 's'}
                        </div>
                      </div>
                    </div>
                    {can('edit_document') ? (
                      <div className="absolute top-1.5 right-1.5 hidden group-hover:flex gap-0.5">
                        <button
                          type="button"
                          title="Rename folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRenameFolder(f);
                          }}
                          className="p-1 text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100 rounded"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteFolder(f);
                          }}
                          className="p-1 text-[#64748B] hover:text-[#B91C1C] hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {visibleDocs.length === 0 ? (
              <div className="p-8 text-center">
                <FolderOpen className="w-8 h-8 text-[#CBD5E1] mx-auto mb-2" />
                <div className="text-sm font-medium text-[#0F172A]">
                  {searching ? 'No certificates match your search.' : 'No certificates here'}
                </div>
                <div className="text-xs text-[#64748B] mt-1">
                  {searching
                    ? ''
                    : currentFolderId === null
                      ? 'Upload certificates above, or create a folder to organise them.'
                      : 'This folder is empty.'}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                    <tr>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Document</th>
                      {searching ? (
                        <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Folder</th>
                      ) : null}
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Type</th>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Size</th>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Uploaded</th>
                      <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {visibleDocs.map((doc) => (
                      <tr key={doc.id} className="h-[44px] hover:bg-[#F1F5F9]">
                        <td className="px-3.5 py-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-7 h-7 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center shrink-0">
                              {doc.mimeType === 'application/pdf' ? (
                                <FileText className="w-3.5 h-3.5" />
                              ) : doc.mimeType.startsWith('image/') ? (
                                <ImageIcon className="w-3.5 h-3.5" />
                              ) : (
                                <FolderOpen className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-[#0F172A] truncate max-w-[280px]" title={docDisplayName(doc)}>
                                {docDisplayName(doc)}
                              </div>
                              <div className="text-[11px] text-[#64748B] truncate max-w-[280px]">
                                {doc.title && doc.title !== doc.fileName ? `${doc.fileName} · ` : ''}
                                {doc.category ?? 'Certificate'}
                              </div>
                            </div>
                          </div>
                        </td>
                        {searching ? (
                          <td className="px-3.5 py-2 text-xs text-[#64748B]">
                            {doc.folderId ? (folderById.get(doc.folderId)?.name ?? '—') : 'Vault root'}
                          </td>
                        ) : null}
                        <td className="px-3.5 py-2 text-xs text-[#64748B] whitespace-nowrap">
                          {doc.mimeType === 'application/pdf' ? 'PDF' : doc.mimeType.startsWith('image/') ? 'Image' : doc.mimeType}
                        </td>
                        <td className="px-3.5 py-2 text-xs text-[#64748B] tabular-nums whitespace-nowrap">{formatSize(doc.sizeBytes)}</td>
                        <td className="px-3.5 py-2 text-xs text-[#64748B] tabular-nums whitespace-nowrap">{formatDate(doc.uploadedAt)}</td>
                        <td className="px-3.5 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(doc)}
                              className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#0F172A] hover:bg-slate-100 rounded-[4px]"
                              title="Preview"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownload(doc)}
                              className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px]"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download
                            </button>
                            {can('edit_document') ? (
                              <>
                                <select
                                  value={doc.folderId ?? 'none'}
                                  onChange={(e) =>
                                    moveDocMutation.mutate({
                                      id: doc.id,
                                      folderId: e.target.value === 'none' ? null : e.target.value,
                                    })
                                  }
                                  className="h-7 px-1.5 text-xs bg-white border border-[#E2E8F0] rounded-[4px] max-w-[110px]"
                                  title="Move to folder"
                                >
                                  <option value="none">Vault root</option>
                                  {folders.map((f) => (
                                    <option key={f.id} value={f.id}>
                                      {f.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => deleteMutation.mutate(doc.id)}
                                  className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 rounded-[4px]"
                                  title="Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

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
