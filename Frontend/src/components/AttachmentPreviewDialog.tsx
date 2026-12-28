import { useEffect, useState } from 'react';
import { Download, FileText, Trash2, X } from 'lucide-react';
import { getAttachmentDownloadUrl } from '../api/attachments';
import type { AttachmentItem } from '../api/types';
import { ErrorBanner } from './ErrorBanner';

interface AttachmentPreviewDialogProps {
  attachment: AttachmentItem | null;
  onClose: () => void;
  /** When provided, the file name becomes editable and can be saved. */
  onRename?: (newName: string) => Promise<void>;
  /** When provided, a delete button is shown (caller confirms + handles errors). */
  onDelete?: () => Promise<void>;
}

/**
 * Inline preview for any stored attachment — images render directly, PDFs in
 * an embedded viewer, anything else offers a download fallback. Optionally
 * supports renaming the file and deleting it (delete removes the object from
 * storage server-side).
 */
export function AttachmentPreviewDialog({
  attachment,
  onClose,
  onRename,
  onDelete,
}: AttachmentPreviewDialogProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setUrl(null);
    setError(null);
    setName(attachment?.fileName ?? '');
    setConfirmDelete(false);
    if (!attachment) return;
    // Not-yet-uploaded file: preview the local File directly — there is no
    // server-side attachment id to resolve a download URL for.
    if (attachment.file) {
      setLoading(false);
      const objectUrl = URL.createObjectURL(attachment.file);
      setUrl(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }
    let cancelled = false;
    setLoading(true);
    getAttachmentDownloadUrl(attachment.id)
      .then((u) => {
        if (!cancelled) setUrl(u);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attachment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!attachment) return null;

  const isImage = attachment.mimeType.startsWith('image/');
  const isPdf = attachment.mimeType === 'application/pdf';
  const nameDirty = onRename !== undefined && name.trim() !== '' && name.trim() !== attachment.fileName;

  const handleRename = async () => {
    if (!onRename || !nameDirty) return;
    setSaving(true);
    setError(null);
    try {
      await onRename(name.trim());
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete) return;
    setSaving(true);
    setError(null);
    try {
      await onDelete();
      onClose();
    } catch (err) {
      setError(err);
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${attachment.fileName}`}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-[8px] shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E2E8F0]">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#0F172A] truncate">{attachment.fileName}</div>
            <div className="text-[11px] text-[#64748B]">
              {isPdf ? 'PDF document' : isImage ? 'Image' : attachment.mimeType}
              {attachment.sizeBytes ? ` · ${(attachment.sizeBytes / 1024).toFixed(1)} KB` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100 rounded-[6px]"
            aria-label="Close preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 bg-slate-100 flex items-center justify-center overflow-auto p-3">
          {loading ? (
            <div className="text-sm text-[#64748B] py-16">Loading preview…</div>
          ) : error ? (
            <div className="text-center py-10 px-4">
              <FileText className="w-10 h-10 text-[#CBD5E1] mx-auto mb-2" />
              <div className="text-sm text-[#0F172A] font-medium">Preview unavailable</div>
              <div className="text-xs text-[#64748B] mt-1">The file could not be loaded — try downloading it instead.</div>
            </div>
          ) : url && isImage ? (
            <img src={url} alt={attachment.fileName} className="max-w-full max-h-[60vh] object-contain" />
          ) : url && isPdf ? (
            <iframe src={url} title={attachment.fileName} className="w-full h-[60vh] bg-white rounded-[6px] border border-[#E2E8F0]" />
          ) : url ? (
            <div className="text-center py-10 px-4">
              <FileText className="w-10 h-10 text-[#CBD5E1] mx-auto mb-2" />
              <div className="text-sm text-[#0F172A] font-medium">{attachment.fileName}</div>
              <div className="text-xs text-[#64748B] mt-1">This file type cannot be previewed inline.</div>
            </div>
          ) : null}
        </div>

        {error ? <div className="px-4 pt-3"><ErrorBanner error={error} /></div> : null}

        <div className="px-4 py-3 border-t border-[#E2E8F0] space-y-3">
          {onRename ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={name}
                maxLength={500}
                onChange={(e) => setName(e.target.value)}
                className="flex-1 h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                aria-label="File name"
              />
              <button
                type="button"
                disabled={!nameDirty || saving}
                onClick={() => void handleRename()}
                className="h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
              >
                Rename
              </button>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2">
            <div>
              {onDelete ? (
                confirmDelete ? (
                  <span className="inline-flex items-center gap-2 text-xs">
                    <span className="text-[#B91C1C] font-medium">Delete this file permanently?</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete()}
                      className="h-7 px-2.5 text-xs font-medium text-white bg-[#B91C1C] hover:bg-red-700 rounded-[4px] disabled:opacity-50"
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmDelete(false)}
                      className="h-7 px-2.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-[4px]"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </a>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3 text-xs font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
