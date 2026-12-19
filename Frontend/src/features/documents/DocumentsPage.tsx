import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  Download,
  Eye,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  createDocumentFolder,
  deleteAttachment,
  deleteDocumentFolder,
  getAttachmentDownloadUrl,
  listDocumentFolders,
  listVaultDocuments,
  updateDocumentFolder,
  updateVaultDocument,
  uploadVaultDocument,
  type DocumentFolder,
  type VaultDocument,
} from '../../api/attachments';
import { listProjects } from '../../api/projects';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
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

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function DocIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType === 'application/pdf') return <FileText className={className} />;
  if (mimeType.startsWith('image/')) return <ImageIcon className={className} />;
  return <FolderOpen className={className} />;
}

export function docDisplayName(doc: VaultDocument): string {
  return doc.title?.trim() || doc.fileName;
}

export function DocumentsPage() {
  const { companyId, can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('');
  const [customCategory, setCustomCategory] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [previewDoc, setPreviewDoc] = useState<VaultDocument | null>(null);

  const docsQuery = useQuery({
    queryKey: ['vault-documents'],
    queryFn: () => listVaultDocuments(),
    enabled: !!companyId,
  });
  // Certificate uploads live in their own section — exclude them here.
  const docs = useMemo(
    () => (docsQuery.data ?? []).filter((d) => d.docKind !== 'certificate'),
    [docsQuery.data],
  );

  const foldersQuery = useQuery({
    queryKey: ['document-folders'],
    queryFn: () => listDocumentFolders(),
    enabled: !!companyId,
  });
  // Vault folders only — certificate folders belong to the Certificates page.
  const folders = useMemo(
    () => (foldersQuery.data ?? []).filter((f) => (f.docKind ?? 'vault') === 'vault'),
    [foldersQuery.data],
  );

  const projectsQuery = useQuery({
    queryKey: [companyId, 'projects', 'folders'],
    queryFn: () => listProjects(companyId || '', undefined, undefined),
    enabled: !!companyId,
  });
  const projects = projectsQuery.data ?? [];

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

  // Total documents inside each folder subtree (for folder card badges).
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

  // Projects that don't have a vault folder yet get a virtual card at root.
  const projectsWithoutFolder = useMemo(() => {
    if (currentFolderId !== null) return [];
    const rooted = new Set(
      folders.filter((f) => f.projectId && !f.parentId).map((f) => f.projectId),
    );
    return projects.filter((p) => !rooted.has(p.id));
  }, [folders, projects, currentFolderId]);

  const searching = q.trim().length > 0;
  const searchResults = useMemo(() => {
    if (!searching) return [];
    const term = q.trim().toLowerCase();
    return docs.filter(
      (d) =>
        docDisplayName(d).toLowerCase().includes(term) ||
        d.fileName.toLowerCase().includes(term),
    );
  }, [docs, q, searching]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['vault-documents'] });
    void qc.invalidateQueries({ queryKey: ['company-documents'] });
    void qc.invalidateQueries({ queryKey: ['document-folders'] });
  };

  const uploadScope = currentFolder?.projectId
    ? { entityType: 'project' as const, entityId: currentFolder.projectId }
    : { entityType: 'company' as const, entityId: companyId || '' };

  const effectiveCategory =
    category === 'Other' && customCategory.trim() ? customCategory.trim() : category || null;
  const needsCustomCategory = category === 'Other' && !customCategory.trim();

  const uploadMutation = useMutation({
    mutationFn: (input: { file: File }) =>
      uploadVaultDocument(input.file, {
        ...uploadScope,
        title: docTitle.trim() || undefined,
        category: effectiveCategory ?? undefined,
        folderId: currentFolderId,
      }),
    onSuccess: (doc) => {
      pushToast({ title: 'Document uploaded', message: docDisplayName(doc), variant: 'success' });
      setPendingFile(null);
      setDocTitle('');
      setCustomCategory('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      pushToast({ title: 'Document deleted', variant: 'success' });
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const moveMutation = useMutation({
    mutationFn: (input: { id: string; folderId: string | null }) =>
      updateVaultDocument(input.id, { folderId: input.folderId }),
    onSuccess: () => invalidate(),
    onError: (err) => setError(err),
  });

  const renameDocMutation = useMutation({
    mutationFn: (input: { id: string; title: string }) =>
      updateVaultDocument(input.id, { title: input.title }),
    onSuccess: () => {
      pushToast({ title: 'Document renamed', variant: 'success' });
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const createFolderMutation = useMutation({
    mutationFn: (name: string) =>
      createDocumentFolder({
        name,
        parentId: currentFolderId,
        projectId: currentFolder?.projectId ?? null,
      }),
    onSuccess: (folder) => {
      pushToast({ title: 'Folder created', message: folder.name, variant: 'success' });
      invalidate();
      setCurrentFolderId(folder.id);
    },
    onError: (err) => setError(err),
  });

  const renameFolderMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      updateDocumentFolder(input.id, { name: input.name }),
    onSuccess: () => invalidate(),
    onError: (err) => setError(err),
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (id: string) => deleteDocumentFolder(id),
    onSuccess: () => {
      pushToast({ title: 'Folder deleted', variant: 'success' });
      if (currentFolderId && !folderById.has(currentFolderId)) setCurrentFolderId(null);
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const ensureProjectFolder = async (projectId: string, projectName: string) => {
    const existing = folders.find((f) => f.projectId === projectId && !f.parentId);
    if (existing) {
      setCurrentFolderId(existing.id);
      return;
    }
    try {
      const folder = await createDocumentFolder({ name: projectName, projectId });
      invalidate();
      setCurrentFolderId(folder.id);
    } catch (err) {
      setError(err);
    }
  };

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

  const handleDownload = async (doc: VaultDocument) => {
    try {
      const url = await getAttachmentDownloadUrl(doc.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err);
    }
  };

  const handleDelete = (doc: VaultDocument) => {
    if (!window.confirm(`Delete "${docDisplayName(doc)}"? This cannot be undone.`)) return;
    deleteMutation.mutate(doc.id);
  };

  const handleRenameDoc = (doc: VaultDocument) => {
    const title = window.prompt('Document title', doc.title ?? doc.fileName);
    if (title === null) return;
    const trimmed = title.trim();
    if (!trimmed || trimmed === (doc.title ?? doc.fileName)) return;
    renameDocMutation.mutate({ id: doc.id, title: trimmed });
  };

  // Folders a document may move into: same scope (project folders for project
  // docs, company folders for company docs) plus the vault root.
  const moveTargetsFor = (doc: VaultDocument): DocumentFolder[] =>
    folders.filter((f) => (doc.entityType === 'project' ? f.projectId === doc.entityId : !f.projectId));

  const destinationLabel = currentFolder
    ? [...ancestors.map((f) => f.name), currentFolder.name].join(' / ')
    : 'Vault root';

  const renderDocRow = (doc: VaultDocument, showFolder = false) => {
    const targets = moveTargetsFor(doc);
    return (
      <tr key={doc.id} className="h-[44px] hover:bg-[#F1F5F9]">
        <td className="px-3.5 py-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center shrink-0">
              <DocIcon mimeType={doc.mimeType} className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="font-medium text-[#0F172A] truncate max-w-[280px]" title={docDisplayName(doc)}>
                {docDisplayName(doc)}
              </div>
              {doc.title && doc.title !== doc.fileName ? (
                <div className="text-[11px] text-[#64748B] truncate max-w-[280px]" title={doc.fileName}>
                  {doc.fileName}
                </div>
              ) : null}
            </div>
          </div>
        </td>
        {showFolder ? (
          <td className="px-3.5 py-2 text-xs text-[#64748B]">
            {doc.folderId ? (folderById.get(doc.folderId)?.name ?? '—') : 'Vault root'}
            {doc.entityType === 'project' ? ' · Project' : ''}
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
                <button
                  type="button"
                  onClick={() => handleRenameDoc(doc)}
                  className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#0F172A] hover:bg-slate-100 rounded-[4px]"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Rename
                </button>
                {targets.length > 0 ? (
                  <select
                    value={doc.folderId ?? 'none'}
                    onChange={(e) =>
                      moveMutation.mutate({
                        id: doc.id,
                        folderId: e.target.value === 'none' ? null : e.target.value,
                      })
                    }
                    className="h-7 px-1.5 text-xs bg-white border border-[#E2E8F0] rounded-[4px] text-[#0F172A]"
                    title="Move to folder"
                  >
                    <option value="none">Vault root</option>
                    {targets.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDelete(doc)}
                  className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 rounded-[4px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </>
            ) : null}
          </div>
        </td>
      </tr>
    );
  };

  const visibleDocs = searching ? searchResults : docsInFolder;

  return (
    <div>
      <PageHeader
        title="Documents"
        subtitle="Company vault — organise title deeds, contracts, certificates and project files into folders"
      />

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
        {can('create_document') ? (
          <div className="card-surface p-5 lg:col-span-1 h-fit">
            <h2 className="text-sm font-semibold text-[#0F172A] mb-1">Upload Document</h2>
            <p className="text-[11px] text-[#64748B] mb-3">
              Destination: <span className="font-medium text-[#0F172A]">{destinationLabel}</span>
            </p>
            <div className="space-y-3">
              <div>
                <label htmlFor="doc-title" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Document title <span className="text-[#64748B] font-normal">(e.g. full contract name)</span>
                </label>
                <input
                  id="doc-title"
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g. Contract for Dar es Salaam Jetty Extension"
                  maxLength={200}
                  className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <div>
                <label htmlFor="doc-category" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Category <span className="text-[#64748B] font-normal">(optional)</span>
                </label>
                <select
                  id="doc-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                >
                  <option value="">None</option>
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
                disabled={!pendingFile || uploadMutation.isPending || needsCustomCategory || !companyId}
                onClick={() => pendingFile && uploadMutation.mutate({ file: pendingFile })}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
              >
                <FileUp className="w-4 h-4" />
                {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
              </button>
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                Open a project folder to file documents under that project — e.g. contracts, approvals and site reports.
              </p>
            </div>
          </div>
        ) : null}

        <div className={`card-surface overflow-hidden ${can('create_document') ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
          {/* Breadcrumb + toolbar */}
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-2">
            <nav className="flex items-center gap-1 text-sm min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className={`inline-flex items-center gap-1 font-medium rounded-[4px] px-1.5 py-0.5 ${
                  currentFolderId === null ? 'text-[#0F172A]' : 'text-[#1E5AA8] hover:bg-[#EFF6FF]'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                Vault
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
                    <FolderOpen className="w-3.5 h-3.5 text-[#1E5AA8]" />
                    {currentFolder.name}
                    {currentFolder.projectId ? (
                      <span className="text-[10px] font-medium text-[#1E5AA8] bg-[#EFF6FF] border border-[#BFDBFE] px-1.5 py-0.5 rounded">
                        {currentFolder.projectName ?? 'Project'}
                      </span>
                    ) : null}
                  </span>
                </span>
              ) : null}
            </nav>
            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search all documents…"
                className="w-full h-8 pl-8 pr-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            {can('create_document') ? (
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
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              {/* Folder grid */}
              {!searching && (childFolders.length > 0 || projectsWithoutFolder.length > 0) ? (
                <div className="px-4 pt-4 pb-2 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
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
                            {f.projectId ? ` · ${f.projectName ?? 'Project'}` : ''}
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
                  {projectsWithoutFolder.map((p) => (
                    <div
                      key={p.id}
                      className="border border-dashed border-[#CBD5E1] rounded-[6px] bg-slate-50/60 p-3 cursor-pointer hover:border-[#1E5AA8] transition-colors"
                      onClick={() => void ensureProjectFolder(p.id, p.name)}
                      title="Open this project's document folder"
                    >
                      <div className="flex items-start gap-2.5">
                        <FolderOpen className="w-7 h-7 text-[#94A3B8] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[#0F172A] truncate">{p.name}</div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {p.code} · Project — click to open
                          </div>
                        </div>
                        <Plus className="w-4 h-4 text-[#64748B] shrink-0 mt-1" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Documents table */}
              {visibleDocs.length === 0 ? (
                <div className="p-8 text-center">
                  <FolderOpen className="w-8 h-8 text-[#CBD5E1] mx-auto mb-2" />
                  <div className="text-sm font-medium text-[#0F172A]">No documents here</div>
                  <div className="text-xs text-[#64748B] mt-1">
                    {searching
                      ? 'No documents match your search.'
                      : docs.length === 0
                        ? 'Upload title deeds, contracts and other records — or open a project folder to file project documents.'
                        : 'This folder is empty. Upload a file using the panel on the left.'}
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
                      {visibleDocs.map((doc) => renderDocRow(doc, searching))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <AttachmentPreviewDialog
        attachment={
          previewDoc
            ? {
                id: previewDoc.id,
                fileName: docDisplayName(previewDoc),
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
                invalidate();
                pushToast({ title: 'Document renamed', variant: 'success' });
              }
            : undefined
        }
        onDelete={
          can('edit_document') && previewDoc
            ? async () => {
                await deleteAttachment(previewDoc.id);
                setPreviewDoc(null);
                invalidate();
                pushToast({ title: 'Document deleted', variant: 'success' });
              }
            : undefined
        }
      />
    </div>
  );
}
