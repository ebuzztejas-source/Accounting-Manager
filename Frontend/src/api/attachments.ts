import { apiRequest, ApiClientError, generateRequestId, isModuleMocked } from './client';
import type { AttachmentItem } from './types';

export type AttachmentEntityType =
  | 'invoice'
  | 'quotation'
  | 'bill'
  | 'payment'
  | 'expense'
  | 'cash_voucher'
  | 'journal_entry'
  | 'employee'
  | 'bank_statement'
  | 'company';

export const RECEIPT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

interface PresignResponse {
  uploadUrl: string;
  storageKey: string;
  expiresIn: number;
}

interface AttachmentView {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: string;
  checksum: string | null;
  createdAt: string;
}

function viewToAttachmentItem(v: AttachmentView, previewUrl = ''): AttachmentItem {
  return {
    id: v.id,
    fileName: v.fileName,
    mimeType: v.mimeType,
    sizeBytes: Number(v.sizeBytes),
    uploadedAt: typeof v.createdAt === 'string' ? v.createdAt : '',
    previewUrl,
  };
}

/** Compress photos on-device: max 1600px long side, JPEG q0.8. PDFs pass through. */
export async function compressReceiptImage(file: File): Promise<File> {
  if (file.type === 'application/pdf' || !file.type.startsWith('image/')) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  if (scale >= 1 && file.type === 'image/jpeg' && file.size <= 400 * 1024) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.8)
  );
  if (!blob) return file;
  const name = file.name.replace(/\.\w+$/, '') + '.jpg';
  return new File([blob], name, { type: 'image/jpeg' });
}

function putWithProgress(url: string, file: File, contentType: string, onProgress?: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new ApiClientError(xhr.status, {
            code: 'UPLOAD_FAILED',
            message: `Storage upload failed (${xhr.status})`,
            requestId: generateRequestId(),
            layer: 'infrastructure',
          }));
    xhr.onerror = () =>
      reject(new ApiClientError(0, {
        code: 'NETWORK_FAILURE',
        message: 'Network error during upload',
        requestId: generateRequestId(),
        layer: 'network',
      }));
    xhr.send(file);
  });
}

/**
 * Full receipt flow: presign → PUT to uploadUrl (progress) → confirm.
 * Throws ApiClientError on any step; caller must surface failure and keep the form.
 */
export async function uploadReceipt(
  entityType: AttachmentEntityType,
  entityId: string,
  file: File,
  onProgress?: (pct: number) => void
): Promise<AttachmentItem> {
  const prepared = await compressReceiptImage(file);
  if (!RECEIPT_MIME_TYPES.has(prepared.type)) {
    throw new ApiClientError(422, {
      code: 'VALIDATION_ERROR',
      message: 'Unsupported file type. Use PDF, JPEG, PNG, WebP or HEIC.',
      requestId: generateRequestId(),
      layer: 'route/validation',
    });
  }
  if (prepared.size > RECEIPT_MAX_BYTES) {
    throw new ApiClientError(422, {
      code: 'VALIDATION_ERROR',
      message: 'File exceeds the 10 MB limit.',
      requestId: generateRequestId(),
      layer: 'route/validation',
    });
  }
  const presign = await apiRequest<PresignResponse>({
    method: 'POST',
    url: '/api/v1/attachments/presign',
    body: {
      entityType,
      entityId,
      fileName: prepared.name,
      mimeType: prepared.type,
      sizeBytes: prepared.size,
    },
  });
  onProgress?.(0);
  await putWithProgress(presign.data.uploadUrl, prepared, prepared.type, onProgress);
  const confirmed = await apiRequest<AttachmentView>({
    method: 'POST',
    url: '/api/v1/attachments/confirm',
    body: { storageKey: presign.data.storageKey },
  });
  return viewToAttachmentItem(confirmed.data);
}

/**
 * Upload a pending dropzone file against a saved entity, then remove any
 * other attachments on that entity (these editors manage a single receipt).
 * No-op in mock mode or when the item has no local File.
 */
export async function uploadPendingReceipt(
  entityType: AttachmentEntityType,
  entityId: string,
  item: AttachmentItem | null | undefined
): Promise<void> {
  const file = item?.file;
  if (!file || isModuleMocked('attachments')) return;
  const uploaded = await uploadReceipt(entityType, entityId, file);
  const existing = await listEntityAttachments(entityType, entityId);
  for (const other of existing) {
    if (other.id !== uploaded.id) {
      await deleteAttachment(other.id).catch(() => undefined);
    }
  }
}

export async function getAttachmentDownloadUrl(id: string): Promise<string> {
  const res = await apiRequest<{ url: string }>({
    method: 'GET',
    url: `/api/v1/attachments/${id}/url`,
  });
  return res.data.url;
}

export async function listEntityAttachments(
  entityType: AttachmentEntityType,
  entityId: string
): Promise<AttachmentItem[]> {
  const res = await apiRequest<AttachmentItem[]>({
    method: 'GET',
    url: `/api/v1/attachments?entityType=${entityType}&entityId=${entityId}`,
    mapResponse: (data) => (data as AttachmentView[]).map((v) => viewToAttachmentItem(v)),
  });
  return res.data;
}

export async function deleteAttachment(id: string): Promise<void> {
  await apiRequest<unknown>({ method: 'DELETE', url: `/api/v1/attachments/${id}` });
}

// ---------- receipts library ----------

export interface ReceiptFilters {
  q?: string;
  entityType?: string;
  contactId?: string;
  projectId?: string;
  siteId?: string;
  from?: string;
  to?: string;
  minAmount?: string;
  maxAmount?: string;
  limit?: number;
  cursor?: string | null;
}

export interface ReceiptRow {
  attachmentId: string;
  entityType: string;
  entityId: string;
  documentNumber: string;
  documentDate: string;
  party: string | null;
  amount: string;
  projectId: string | null;
  projectName: string | null;
  siteId: string | null;
  siteName: string | null;
  fileName: string;
  mimeType: string;
  thumbnail: boolean;
}

export async function searchReceipts(
  filters: ReceiptFilters
): Promise<{ items: ReceiptRow[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const res = await apiRequest<ReceiptRow[]>({
    method: 'GET',
    url: `/api/v1/receipts?${params.toString()}`,
  });
  return { items: res.data, nextCursor: res.meta?.nextCursor ?? null };
}
