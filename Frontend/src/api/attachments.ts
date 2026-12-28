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
  | 'bank_transfer'
  | 'payroll_run'
  | 'cash_requirement'
  | 'salary_advance'
  | 'company'
  | 'project';

export const RECEIPT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

interface AttachmentView {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: string;
  checksum: string | null;
  category: string | null;
  title: string | null;
  folderId: string | null;
  docKind?: string | null;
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
    category: v.category ?? null,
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

/**
 * Upload flow: POST the file to /attachments/upload (server writes it to
 * object storage — no browser→R2 CORS dependency). Throws ApiClientError on
 * failure; caller must surface it and keep the form.
 */
export async function uploadReceipt(
  entityType: AttachmentEntityType,
  entityId: string,
  file: File,
  onProgress?: (pct: number) => void,
  category?: string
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
  onProgress?.(10);
  const form = new FormData();
  form.set('entityType', entityType);
  form.set('entityId', entityId);
  if (category) form.set('category', category);
  form.set('file', prepared, prepared.name);
  const res = await apiRequest<AttachmentItem>({
    method: 'POST',
    url: '/api/v1/attachments/upload',
    body: form,
    mapResponse: (d) => viewToAttachmentItem(d as AttachmentView),
  });
  onProgress?.(100);
  return res.data;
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
  const uploaded = await uploadReceipt(entityType, entityId, file, undefined, item?.category ?? undefined);
  const existing = await listEntityAttachments(entityType, entityId);
  for (const other of existing) {
    if (other.id !== uploaded.id) {
      await deleteAttachment(other.id).catch(() => undefined);
    }
  }
}

/**
 * Multi-document variant for entities that keep several uploads (e.g. an
 * invoice with an "invoice" doc plus an "efd" doc). Uploads every item that
 * still has a local File, preserving each item's category, and leaves all
 * other attachments on the entity untouched.
 */
export async function uploadPendingAttachments(
  entityType: AttachmentEntityType,
  entityId: string,
  items: ReadonlyArray<AttachmentItem | null | undefined>
): Promise<void> {
  if (isModuleMocked('attachments')) return;
  for (const item of items) {
    if (!item?.file) continue;
    await uploadReceipt(entityType, entityId, item.file, undefined, item.category ?? undefined);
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

// ---------- document vault (company + project folders) ----------

export interface VaultDocument {
  id: string;
  entityType: 'company' | 'project';
  entityId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: string | null;
  title: string | null;
  folderId: string | null;
  docKind: 'certificate' | 'vault' | null;
  uploadedAt: string;
}

/** Backwards-compatible alias used by the certificates onboarding page. */
export type CompanyDocument = VaultDocument;

function viewToVaultDocument(v: AttachmentView): VaultDocument {
  return {
    id: v.id,
    entityType: v.entityType === 'project' ? 'project' : 'company',
    entityId: v.entityId,
    fileName: v.fileName,
    mimeType: v.mimeType,
    sizeBytes: Number(v.sizeBytes),
    category: v.category ?? null,
    title: v.title ?? null,
    folderId: v.folderId ?? null,
    docKind: v.docKind === 'certificate' || v.docKind === 'vault' ? v.docKind : null,
    uploadedAt: typeof v.createdAt === 'string' ? v.createdAt : '',
  };
}

/** All vault documents (company + project scopes) for the documents explorer. */
export async function listVaultDocuments(): Promise<VaultDocument[]> {
  const res = await apiRequest<AttachmentView[]>({
    method: 'GET',
    url: '/api/v1/attachments?entityType=company,project',
  });
  return res.data.map(viewToVaultDocument);
}

/** Company-scope vault documents only (certificates onboarding). */
export async function listCompanyDocuments(companyId: string): Promise<CompanyDocument[]> {
  const res = await apiRequest<AttachmentView[]>({
    method: 'GET',
    url: `/api/v1/attachments?entityType=company&entityId=${companyId}`,
  });
  // Certificates page shows only certificate uploads — general vault
  // documents (doc_kind='vault') live in the Documents explorer instead.
  return res.data.filter((v) => v.docKind !== 'vault').map(viewToVaultDocument);
}

export interface VaultUploadOptions {
  entityType: 'company' | 'project';
  entityId: string;
  category?: string | null;
  title?: string;
  folderId?: string | null;
  /** 'certificate' for the certificates page; defaults to 'vault'. */
  docKind?: 'certificate' | 'vault';
}

export async function uploadVaultDocument(
  file: File,
  options: VaultUploadOptions,
  onProgress?: (pct: number) => void
): Promise<VaultDocument> {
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
  onProgress?.(10);
  const form = new FormData();
  form.set('entityType', options.entityType);
  form.set('entityId', options.entityId);
  if (options.category) form.set('category', options.category);
  if (options.title) form.set('title', options.title);
  if (options.folderId) form.set('folderId', options.folderId);
  form.set('docKind', options.docKind ?? 'vault');
  form.set('file', prepared, prepared.name);
  const res = await apiRequest<AttachmentView>({
    method: 'POST',
    url: '/api/v1/attachments/upload',
    body: form,
  });
  onProgress?.(100);
  return viewToVaultDocument(res.data);
}

export async function uploadCompanyDocument(
  companyId: string,
  file: File,
  category: string,
  onProgress?: (pct: number) => void
): Promise<CompanyDocument> {
  return uploadVaultDocument(
    file,
    { entityType: 'company', entityId: companyId, category, docKind: 'certificate' },
    onProgress,
  );
}

export async function updateVaultDocument(
  id: string,
  changes: { title?: string | null; category?: string | null; folderId?: string | null }
): Promise<VaultDocument> {
  const res = await apiRequest<AttachmentView, typeof changes>({
    method: 'PATCH',
    url: `/api/v1/attachments/${id}`,
    body: changes,
  });
  return viewToVaultDocument(res.data);
}

// ---------- document folders ----------

export interface DocumentFolder {
  id: string;
  parentId: string | null;
  projectId: string | null;
  projectName: string | null;
  name: string;
  docKind?: string;
  docCount: number;
  createdAt: string;
  updatedAt: string;
}

export async function listDocumentFolders(): Promise<DocumentFolder[]> {
  const res = await apiRequest<DocumentFolder[]>({
    method: 'GET',
    url: '/api/v1/document-folders',
  });
  return res.data;
}

export async function createDocumentFolder(input: {
  name: string;
  parentId?: string | null;
  projectId?: string | null;
  docKind?: 'vault' | 'certificate';
}): Promise<DocumentFolder> {
  const res = await apiRequest<DocumentFolder>({
    method: 'POST',
    url: '/api/v1/document-folders',
    body: input,
  });
  return res.data;
}

export async function updateAttachmentFileName(id: string, fileName: string): Promise<void> {
  await apiRequest<unknown, { fileName: string }>({
    method: 'PATCH',
    url: `/api/v1/attachments/${id}`,
    body: { fileName },
  });
}

export async function updateDocumentFolder(
  id: string,
  changes: { name?: string; parentId?: string | null }
): Promise<DocumentFolder> {
  const res = await apiRequest<DocumentFolder>({
    method: 'PATCH',
    url: `/api/v1/document-folders/${id}`,
    body: changes,
  });
  return res.data;
}

export async function deleteDocumentFolder(id: string): Promise<void> {
  await apiRequest<unknown>({ method: 'DELETE', url: `/api/v1/document-folders/${id}` });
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
