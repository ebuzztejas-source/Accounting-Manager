import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  deleteAttachment,
  updateAttachmentFileName,
  type AttachmentEntityType,
} from '../api/attachments';
import type { AttachmentItem } from '../api/types';
import { useToast } from './Toast';

/**
 * Shared preview/rename/delete actions for attachments hanging off a single
 * entity (invoice, bill, expense, ...). Rename edits the stored file name;
 * delete removes the DB row AND the object in storage. Only works while the
 * parent document is editable — the backend rejects deletes on posted docs.
 */
export function useAttachmentActions(entityType: AttachmentEntityType, entityId: string | undefined) {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [preview, setPreview] = useState<AttachmentItem | null>(null);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['attachments', entityType, entityId] });
  };

  const rename = async (newName: string) => {
    if (!preview) return;
    await updateAttachmentFileName(preview.id, newName);
    setPreview((prev) => (prev ? { ...prev, fileName: newName } : prev));
    invalidate();
    pushToast({ title: 'File renamed', message: newName, variant: 'success' });
  };

  const remove = async () => {
    if (!preview) return;
    await deleteAttachment(preview.id);
    setPreview(null);
    invalidate();
    pushToast({ title: 'Attachment deleted', variant: 'success' });
  };

  /** For the dropzone trash button on an already-persisted attachment. */
  const removeItem = async (item: AttachmentItem): Promise<boolean> => {
    try {
      await deleteAttachment(item.id);
    } catch (err) {
      pushToast({
        title: 'Could not delete attachment',
        message: err instanceof Error ? err.message : 'Delete failed.',
        variant: 'error',
      });
      return false;
    }
    setPreview((prev) => (prev?.id === item.id ? null : prev));
    invalidate();
    pushToast({ title: 'Attachment deleted', variant: 'success' });
    return true;
  };

  return { preview, setPreview, rename, remove, removeItem };
}
