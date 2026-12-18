import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText, FileUp, FolderOpen, Image as ImageIcon, Trash2 } from 'lucide-react';
import {
  createDocumentFolder,
  deleteAttachment,
  getAttachmentDownloadUrl,
  listDocumentFolders,
  listVaultDocuments,
  updateVaultDocument,
  uploadVaultDocument,
  type VaultDocument,
} from '../../api/attachments';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentPreviewDialog } from '../../components/AttachmentPreviewDialog';
import { ErrorBanner } from '../../components/ErrorBanner';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { docDisplayName, formatSize } from '../documents/DocumentsPage';

function DocIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType === 'application/pdf') return <FileText className={className} />;
  if (mimeType.startsWith('image/')) return <ImageIcon className={className} />;
  return <FolderOpen className={className} />;
}

/**
 * Project-scoped document files (contracts, approvals, site reports).
 * Uploads are filed into the project's vault folder so they also appear in
 * the Documents explorer.
 */
export function ProjectFilesPanel({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [previewDoc, setPreviewDoc] = useState<VaultDocument | null>(null);

  const docsQuery = useQuery({
    queryKey: ['vault-documents'],
    queryFn: () => listVaultDocuments(),
  });
  const docs = (docsQuery.data ?? []).filter(
    (d) => d.entityType === 'project' && d.entityId === projectId,
  );

  const foldersQuery = useQuery({
    queryKey: ['document-folders'],
    queryFn: () => listDocumentFolders(),
  });
  const projectFolder = (foldersQuery.data ?? []).find(
    (f) => f.projectId === projectId && !f.parentId,
  );

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['vault-documents'] });
    void qc.invalidateQueries({ queryKey: ['document-folders'] });
    void qc.invalidateQueries({ queryKey: ['company-documents'] });
  };

  const ensureFolderId = async (): Promise<string | null> => {
    if (projectFolder) return projectFolder.id;
    const folder = await createDocumentFolder({ name: projectName, projectId });
    return folder.id;
  };

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const folderId = await ensureFolderId();
      return uploadVaultDocument(file, {
        entityType: 'project',
        entityId: projectId,
        title: title.trim() || undefined,
        folderId,
      });
    },
    onSuccess: (doc) => {
      pushToast({ title: 'File uploaded', message: docDisplayName(doc), variant: 'success' });
      setPendingFile(null);
      setTitle('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => {
      pushToast({ title: 'File deleted', variant: 'success' });
      invalidate();
    },
    onError: (err) => setError(err),
  });

  const handleDownload = async (doc: VaultDocument) => {
    try {
      const url = await getAttachmentDownloadUrl(doc.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="card-surface overflow-hidden">
      <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#0F172A]">Project Files</h3>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            Contracts, approvals and site documents — also visible under the project's folder in Documents.
          </p>
        </div>
        <span className="text-xs text-[#64748B] tabular-nums">{docs.length} file{docs.length === 1 ? '' : 's'}</span>
      </div>

      {error ? <div className="px-4 pt-3"><ErrorBanner error={error} /></div> : null}

      {can('create_document') ? (
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[200px]">
            <label htmlFor="project-file-title" className="block text-xs font-medium text-[#0F172A] mb-1">
              Document title <span className="text-[#64748B] font-normal">(optional — e.g. contract name)</span>
            </label>
            <input
              id="project-file-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Signed contract — Bagamoyo Jetty"
              maxLength={200}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label htmlFor="project-file" className="block text-xs font-medium text-[#0F172A] mb-1">
              File <span className="text-[#64748B] font-normal">(PDF, JPG, PNG, WebP, HEIC — max 10 MB)</span>
            </label>
            <input
              id="project-file"
              ref={fileInputRef}
              type="file"
              accept=".pdf,image/jpeg,image/png,image/webp,image/heic"
              onChange={(e) => setPendingFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs text-[#64748B] file:mr-3 file:h-8 file:px-3 file:text-xs file:font-medium file:text-[#0F172A] file:bg-white file:border file:border-[#E2E8F0] file:rounded-[6px] hover:file:bg-slate-50"
            />
          </div>
          <button
            type="button"
            disabled={!pendingFile || uploadMutation.isPending}
            onClick={() => pendingFile && uploadMutation.mutate(pendingFile)}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
          >
            <FileUp className="w-4 h-4" />
            {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
          </button>
        </div>
      ) : null}

      {docsQuery.isLoading ? (
        <div className="p-4 space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : docs.length === 0 ? (
        <div className="p-8 text-center">
          <FolderOpen className="w-8 h-8 text-[#CBD5E1] mx-auto mb-2" />
          <div className="text-sm font-medium text-[#0F172A]">No project files yet</div>
          <div className="text-xs text-[#64748B] mt-1">
            Upload the contract, approvals or site reports for this project.
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-[#E2E8F0]">
          {docs.map((doc) => (
            <li key={doc.id} className="px-4 py-2.5 flex items-center gap-3">
              <span className="w-8 h-8 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center shrink-0">
                <DocIcon mimeType={doc.mimeType} className="w-4 h-4" />
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-[#0F172A] truncate" title={docDisplayName(doc)}>
                  {docDisplayName(doc)}
                </div>
                <div className="text-[11px] text-[#64748B] truncate">
                  {doc.title && doc.title !== doc.fileName ? `${doc.fileName} · ` : ''}
                  {formatSize(doc.sizeBytes)} · {formatDate(doc.uploadedAt)}
                </div>
              </div>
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
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete "${docDisplayName(doc)}"? This cannot be undone.`)) {
                      deleteMutation.mutate(doc.id);
                    }
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 rounded-[4px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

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
                pushToast({ title: 'File renamed', variant: 'success' });
              }
            : undefined
        }
        onDelete={
          can('edit_document') && previewDoc
            ? async () => {
                await deleteAttachment(previewDoc.id);
                setPreviewDoc(null);
                invalidate();
                pushToast({ title: 'File deleted', variant: 'success' });
              }
            : undefined
        }
      />
    </div>
  );
}
