import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Trash2, Upload } from 'lucide-react';
import {
  deleteAttachment,
  getAttachmentDownloadUrl,
  listEntityAttachments,
  uploadReceipt,
  type AttachmentEntityType,
} from '../api/attachments';
import { isModuleMocked } from '../api/client';
import type { AttachmentItem } from '../api/types';
import { Drawer } from './Drawer';
import { useToast } from './Toast';

interface EntityAttachmentsDialogProps {
  open: boolean;
  onClose: () => void;
  entityType: AttachmentEntityType;
  entityId: string;
  title: string;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * Upload/view/delete panel for attachments hanging off any persisted record
 * (payment, transfer, payroll run, cash requirement, advance, ...). Files go
 * straight to object storage via the attachments API — no draft lifecycle.
 */
export function EntityAttachmentsDialog({
  open,
  onClose,
  entityType,
  entityId,
  title,
}: EntityAttachmentsDialogProps) {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['attachments', entityType, entityId],
    queryFn: () => listEntityAttachments(entityType, entityId),
    enabled: open && !!entityId && !isModuleMocked('attachments'),
  });

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: ['attachments', entityType, entityId] });

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadReceipt(entityType, entityId, file);
      }
      await invalidate();
      pushToast({
        title: files.length === 1 ? 'File uploaded' : `${files.length} files uploaded`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Upload failed',
        message: err instanceof Error ? err.message : 'Could not upload the file.',
        variant: 'error',
      });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleView = async (item: AttachmentItem) => {
    try {
      const url = await getAttachmentDownloadUrl(item.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      pushToast({
        title: 'Could not open file',
        message: err instanceof Error ? err.message : 'Download failed.',
        variant: 'error',
      });
    }
  };

  const handleDelete = async (item: AttachmentItem) => {
    try {
      await deleteAttachment(item.id);
      await invalidate();
      pushToast({ title: 'Attachment deleted', variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Could not delete',
        message: err instanceof Error ? err.message : 'Delete failed — the document may already be posted.',
        variant: 'error',
      });
    }
  };

  const mocked = isModuleMocked('attachments');

  return (
    <Drawer open={open} title="Attachments" subtitle={title} onClose={onClose}>
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {mocked ? (
          <p className="text-sm text-[#64748B]">
            Attachments are not available in demo mode.
          </p>
        ) : (
          <>
            <div className="border border-dashed border-[#CBD5E1] rounded-[6px] bg-slate-50/70 p-4 text-center">
              <input
                ref={inputRef}
                type="file"
                accept="image/*,.pdf"
                multiple
                className="hidden"
                disabled={uploading}
                onChange={(e) => void handleFiles(e.target.files)}
              />
              <Upload className="w-5 h-5 text-[#64748B] mx-auto mb-1.5" />
              <div className="text-xs text-[#0F172A] font-medium">
                Drag PDFs or photos here, or{' '}
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => inputRef.current?.click()}
                  className="text-[#1E5AA8] hover:underline font-semibold"
                >
                  browse files
                </button>
              </div>
              <div className="text-[11px] text-[#64748B] mt-1">
                PDF, JPEG, PNG, WebP or HEIC — up to 10 MB each
              </div>
              {uploading && <div className="text-[11px] text-[#1E5AA8] mt-2">Uploading…</div>}
            </div>

            {isLoading ? (
              <p className="text-sm text-[#64748B]">Loading…</p>
            ) : items.length === 0 ? (
              <p className="text-sm text-[#64748B]">No files attached yet.</p>
            ) : (
              <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[6px]">
                {items.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                    <FileText className="w-4 h-4 text-[#1E5AA8] shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-[#0F172A] truncate">
                        {item.fileName}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {formatSize(item.sizeBytes)}
                        {item.uploadedAt
                          ? ` · ${new Date(item.uploadedAt).toLocaleDateString()}`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleView(item)}
                      className="p-1.5 text-[#64748B] hover:text-[#1E5AA8] rounded-[6px]"
                      aria-label={`Open ${item.fileName}`}
                      title="Open"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] rounded-[6px]"
                      aria-label={`Delete ${item.fileName}`}
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
