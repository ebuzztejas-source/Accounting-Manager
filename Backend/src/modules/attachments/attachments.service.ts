import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor } from '../../pagination.js';
import { getStorage, storageKeyFor } from '../../lib/storage.js';
import type { RequestMetadata } from '../auth/auth.types.js';

export const RECEIPT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
const PRESIGN_TTL_SECONDS = 900;
const DOWNLOAD_TTL_SECONDS = 300;
const PENDING_TTL_MINUTES = 15;

const ENTITY_TABLES: Record<
  string,
  { table: string; draftable: boolean; deletableStatuses?: string[] }
> = {
  invoice: { table: 'invoices', draftable: true },
  quotation: { table: 'quotations', draftable: true },
  bill: { table: 'bills', draftable: true },
  payment: { table: 'payments', draftable: false },
  expense: { table: 'expenses', draftable: true },
  cash_voucher: { table: 'cash_vouchers', draftable: true },
  journal_entry: { table: 'journal_entries', draftable: true },
  employee: { table: 'employees', draftable: false },
  bank_statement: { table: 'bank_statements', draftable: false },
  bank_transfer: { table: 'bank_transfers', draftable: false },
  payroll_run: { table: 'payroll_runs', draftable: true },
  cash_requirement: {
    table: 'cash_requirements',
    draftable: true,
    deletableStatuses: ['pending'],
  },
  salary_advance: {
    table: 'salary_advances',
    draftable: true,
    deletableStatuses: ['open'],
  },
  company: { table: 'companies', draftable: false },
  project: { table: 'projects', draftable: false },
};

/** Vault-style entities whose attachments have no draft lifecycle — always deletable. */
const VAULT_ENTITY_TYPES = new Set(['company', 'project']);

export const ATTACHMENT_ENTITY_TYPES = new Set(Object.keys(ENTITY_TABLES));

function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a valid id.`, {
      layer: 'route/validation',
    });
  }
  return value;
}

async function assertEntityInCompany(
  executor: Queryable | undefined,
  companyId: string,
  entityType: string,
  entityId: string,
): Promise<void> {
  const mapping = ENTITY_TABLES[entityType];
  if (!mapping) {
    throw new AppError('VALIDATION_ERROR', 'entityType is not supported.', {
      layer: 'route/validation',
    });
  }
  if (mapping.table === 'companies' && entityId !== companyId) {
    throw new AppError('NOT_FOUND', 'The document was not found.', { layer: 'repository/SQL' });
  }
  const result =
    mapping.table === 'companies'
      ? await query<{ id: string }>(`SELECT id FROM companies WHERE id = $1`, [entityId], executor)
      : await query<{ id: string }>(
        `SELECT id FROM ${mapping.table} WHERE company_id = $1 AND id = $2`,
        [companyId, entityId],
        executor,
      );
  if (!result.rows[0]) {
    throw new AppError('NOT_FOUND', 'The document was not found.', { layer: 'repository/SQL' });
  }
}

/** Real attachment check used by receipt-gated postings (replaces the B6 stub). */
export async function hasAttachment(
  executor: Queryable | undefined,
  entityType: string,
  entityId: string,
): Promise<boolean> {
  const result = await query<{ id: string }>(
    `SELECT id FROM attachments
      WHERE entity_type = $1 AND entity_id = $2 LIMIT 1`,
    [entityType, entityId],
    executor,
  );
  return result.rows.length > 0;
}

export interface AttachmentView {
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
  docKind: string | null;
  createdAt: unknown;
}

const attachmentColumns = `id, entity_type AS "entityType", entity_id AS "entityId",
  file_name AS "fileName", mime_type AS "mimeType", size_bytes::text AS "sizeBytes",
  checksum, category, title, folder_id AS "folderId", doc_kind AS "docKind",
  created_at AS "createdAt"`;

export async function presignAttachment(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ uploadUrl: string; storageKey: string; expiresIn: number }> {
  const entityType = typeof body.entityType === 'string' ? body.entityType : '';
  const entityId = uuid(body.entityId, 'entityId');
  const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
  const sizeBytes = Number(body.sizeBytes);
  if (!fileName || fileName.length > 500) {
    throw new AppError('VALIDATION_ERROR', 'fileName is required.', { layer: 'route/validation' });
  }
  if (!RECEIPT_MIME_TYPES.has(mimeType)) {
    throw new AppError('VALIDATION_ERROR', 'The file type is not supported.', {
      layer: 'route/validation',
    });
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > RECEIPT_MAX_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'sizeBytes must be between 1 and 10485760.', {
      layer: 'route/validation',
    });
  }
  const docKind = parseDocKind(body.docKind);
  await assertEntityInCompany(undefined, companyId, entityType, entityId);
  const { key } = storageKeyFor(companyId, mimeType);
  await query(
    `INSERT INTO attachment_uploads
       (company_id, storage_key, entity_type, entity_id, file_name,
        mime_type, size_bytes, expires_at, uploaded_by, doc_kind)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + ($8 || ' minutes')::interval, $9, $10)`,
    [
      companyId,
      key,
      entityType,
      entityId,
      fileName,
      mimeType,
      sizeBytes,
      String(PENDING_TTL_MINUTES),
      metadata.actorUserId,
      docKind,
    ],
  );
  const uploadUrl = await getStorage().presignPut(key, mimeType, RECEIPT_MAX_BYTES, PRESIGN_TTL_SECONDS);
  return { uploadUrl, storageKey: key, expiresIn: PRESIGN_TTL_SECONDS };
}

export async function confirmAttachment(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AttachmentView> {
  const storageKey = typeof body.storageKey === 'string' ? body.storageKey.trim() : '';
  if (!storageKey) {
    throw new AppError('VALIDATION_ERROR', 'storageKey is required.', { layer: 'route/validation' });
  }
  const checksum =
    body.checksum === undefined || body.checksum === null
      ? null
      : typeof body.checksum === 'string'
        ? body.checksum.slice(0, 200)
        : null;
  return confirmUpload(companyId, storageKey, checksum, metadata);
}

async function confirmUpload(
  companyId: string,
  storageKey: string,
  checksum: string | null,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AttachmentView> {
  const userId = metadata.actorUserId;
  const pending = await query<{
    id: string;
    entityType: string;
    entityId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: string;
    expiresAt: string;
    docKind: string | null;
  }>(
    `SELECT id, entity_type AS "entityType", entity_id AS "entityId",
            file_name AS "fileName", mime_type AS "mimeType",
            size_bytes::text AS "sizeBytes", expires_at::text AS "expiresAt",
            doc_kind AS "docKind"
       FROM attachment_uploads
      WHERE storage_key = $1 AND company_id = $2
      FOR UPDATE`,
    [storageKey, companyId],
  );
  const upload = pending.rows[0];
  if (!upload) {
    throw new AppError('NOT_FOUND', 'The upload was not found or already confirmed.', {
      layer: 'repository/SQL',
    });
  }
  if (new Date(upload.expiresAt).getTime() < Date.now()) {
    throw new AppError('VALIDATION_ERROR', 'The upload session has expired.', {
      layer: 'service',
    });
  }
  const head = await getStorage().head(storageKey);
  if (head.size !== Number(upload.sizeBytes)) {
    throw new AppError('VALIDATION_ERROR', 'The uploaded object size does not match.', {
      details: { expected: upload.sizeBytes, actual: head.size },
      layer: 'service',
    });
  }
  return withTx(
    { requestId: metadata.requestId, userId },
    async (client) => {
      const inserted = await query<AttachmentView>(
        `INSERT INTO attachments
           (company_id, entity_type, entity_id, storage_key, file_name,
            mime_type, size_bytes, checksum, doc_kind, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING ${attachmentColumns}`,
        [
          companyId,
          upload.entityType,
          upload.entityId,
          storageKey,
          upload.fileName,
          upload.mimeType,
          upload.sizeBytes,
          checksum,
          upload.docKind,
          userId,
        ],
        client,
      );
      await query(`DELETE FROM attachment_uploads WHERE id = $1`, [upload.id], client);
      const attachment = inserted.rows[0];
      if (!attachment) {
        throw new AppError('INTERNAL', 'The attachment could not be confirmed.', {
          layer: 'repository/SQL',
        });
      }
      return attachment;
    },
  );
}

/**
 * Folders only organise vault documents (company + project scopes). The
 * folder's project scope must match the attachment's entity: a project
 * document can only live in folders owned by that project, a company
 * document only in company folders.
 */
async function assertFolderScope(
  companyId: string,
  folderId: string,
  entityType: string,
  entityId: string,
  docKind?: string | null,
): Promise<void> {
  if (!VAULT_ENTITY_TYPES.has(entityType)) {
    throw new AppError('VALIDATION_ERROR', 'folderId is only supported for company and project documents.', {
      layer: 'route/validation',
    });
  }
  const expectedProject = entityType === 'project' ? entityId : null;
  const result = await query<{ projectId: string | null; docKind: string }>(
    `SELECT project_id AS "projectId", doc_kind AS "docKind" FROM document_folders
      WHERE id = $1 AND company_id = $2`,
    [folderId, companyId],
  );
  const folder = result.rows[0];
  if (!folder) {
    throw new AppError('NOT_FOUND', 'The folder was not found.', { layer: 'repository/SQL' });
  }
  if ((folder.projectId ?? null) !== expectedProject) {
    throw new AppError('VALIDATION_ERROR', 'The folder does not belong to this scope.', {
      layer: 'route/validation',
    });
  }
  if (docKind !== undefined) {
    const kind = docKind ?? 'vault';
    if ((folder.docKind ?? 'vault') !== kind) {
      throw new AppError('VALIDATION_ERROR', 'The folder belongs to a different documents section.', {
        layer: 'route/validation',
      });
    }
  }
}

function parseDocKind(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (value !== 'certificate' && value !== 'vault') {
    throw new AppError('VALIDATION_ERROR', 'docKind must be "certificate" or "vault".', {
      layer: 'route/validation',
    });
  }
  return value;
}

function optionalTitle(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'title must be a string.', { layer: 'route/validation' });
  }
  const trimmed = value.trim();
  if (trimmed.length > 200) {
    throw new AppError('VALIDATION_ERROR', 'title is too long (max 200 characters).', {
      layer: 'route/validation',
    });
  }
  return trimmed || null;
}

/**
 * Server-side upload: the API receives the file bytes directly (no browser →
 * object-storage CORS dependency) and writes the object itself.
 */
export async function uploadAttachmentDirect(
  companyId: string,
  input: {
    entityType: string;
    entityId: string;
    fileName: string;
    mimeType: string;
    category?: string;
    title?: string;
    folderId?: string;
    docKind?: string;
  },
  file: Buffer,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AttachmentView> {
  const entityId = uuid(input.entityId, 'entityId');
  const fileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const mimeType = typeof input.mimeType === 'string' ? input.mimeType : '';
  const category =
    typeof input.category === 'string' && input.category.trim()
      ? input.category.trim().slice(0, 60)
      : null;
  const title = optionalTitle(input.title);
  const docKind = parseDocKind(input.docKind);
  const folderId =
    typeof input.folderId === 'string' && input.folderId.trim()
      ? uuid(input.folderId.trim(), 'folderId')
      : null;
  if (!fileName || fileName.length > 500) {
    throw new AppError('VALIDATION_ERROR', 'fileName is required.', { layer: 'route/validation' });
  }
  if (!RECEIPT_MIME_TYPES.has(mimeType)) {
    throw new AppError('VALIDATION_ERROR', 'The file type is not supported.', {
      layer: 'route/validation',
    });
  }
  if (file.length === 0 || file.length > RECEIPT_MAX_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'The file must be between 1 byte and 10 MB.', {
      layer: 'route/validation',
    });
  }
  await assertEntityInCompany(undefined, companyId, input.entityType, entityId);
  if (folderId) {
    await assertFolderScope(companyId, folderId, input.entityType, entityId, docKind ?? 'vault');
  }
  const { key } = storageKeyFor(companyId, mimeType);
  await getStorage().put(key, file, mimeType);
  try {
    return await withTx(
      { requestId: metadata.requestId, userId: metadata.actorUserId },
      async (client) => {
        const inserted = await query<AttachmentView>(
          `INSERT INTO attachments
             (company_id, entity_type, entity_id, storage_key, file_name,
              mime_type, size_bytes, checksum, category, title, folder_id, doc_kind, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12)
           RETURNING ${attachmentColumns}`,
          [companyId, input.entityType, entityId, key, fileName, mimeType, file.length, category, title, folderId, docKind, metadata.actorUserId],
          client,
        );
        const attachment = inserted.rows[0];
        if (!attachment) {
          throw new AppError('INTERNAL', 'The attachment could not be saved.', {
            layer: 'repository/SQL',
          });
        }
        return attachment;
      },
    );
  } catch (error) {
    await getStorage().delete(key).catch(() => undefined);
    throw error;
  }
}

export async function listAttachments(
  companyId: string,
  entityType: unknown,
  entityId: unknown,
  folderId?: unknown,
): Promise<AttachmentView[]> {
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (entityType !== undefined && entityType !== '') {
    if (typeof entityType !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'entityType is not supported.', {
        layer: 'route/validation',
      });
    }
    const types = entityType.split(',').map((t) => t.trim()).filter(Boolean);
    if (types.length === 0 || types.some((t) => !ATTACHMENT_ENTITY_TYPES.has(t))) {
      throw new AppError('VALIDATION_ERROR', 'entityType is not supported.', {
        layer: 'route/validation',
      });
    }
    values.push(types);
    conditions.push(`entity_type = ANY($${values.length}::text[])`);
  }
  if (entityId !== undefined && entityId !== '') {
    values.push(uuid(entityId, 'entityId'));
    conditions.push(`entity_id = $${values.length}::uuid`);
  }
  if (folderId !== undefined && folderId !== '') {
    if (folderId === 'none') {
      conditions.push(`folder_id IS NULL`);
    } else if (typeof folderId === 'string') {
      values.push(uuid(folderId, 'folderId'));
      conditions.push(`folder_id = $${values.length}::uuid`);
    } else {
      throw new AppError('VALIDATION_ERROR', 'folderId must be a uuid or "none".', {
        layer: 'route/validation',
      });
    }
  }
  const result = await query<AttachmentView>(
    `SELECT ${attachmentColumns} FROM attachments
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC
      LIMIT 500`,
    values,
  );
  return result.rows;
}

export async function attachmentDownloadUrl(
  companyId: string,
  id: string,
): Promise<{ url: string; expiresIn: number }> {
  uuid(id, 'id');
  const result = await query<{ id: string; storageKey: string }>(
    `SELECT id, storage_key AS "storageKey" FROM attachments
      WHERE id = $1 AND company_id = $2`,
    [id, companyId],
  );
  const attachment = result.rows[0];
  if (!attachment) {
    throw new AppError('NOT_FOUND', 'The attachment was not found.', { layer: 'repository/SQL' });
  }
  const url = await getStorage().presignGet(attachment.storageKey, DOWNLOAD_TTL_SECONDS);
  return { url, expiresIn: DOWNLOAD_TTL_SECONDS };
}

export async function deleteAttachment(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  uuid(id, 'id');
  const result = await query<{
    id: string;
    entityType: string;
    entityId: string;
    storageKey: string;
  }>(
    `SELECT id, entity_type AS "entityType", entity_id AS "entityId",
            storage_key AS "storageKey"
       FROM attachments WHERE id = $1 AND company_id = $2`,
    [id, companyId],
  );
  const attachment = result.rows[0];
  if (!attachment) {
    throw new AppError('NOT_FOUND', 'The attachment was not found.', { layer: 'repository/SQL' });
  }
  const mapping = ENTITY_TABLES[attachment.entityType];
  let parentIsDraft = false;
  if (mapping?.draftable) {
    const parent = await query<{ status: string }>(
      `SELECT status FROM ${mapping.table} WHERE id = $1 AND company_id = $2`,
      [attachment.entityId, companyId],
    );
    const editableStatuses = mapping.deletableStatuses ?? ['draft'];
    parentIsDraft = editableStatuses.includes(parent.rows[0]?.status ?? '');
  }
  // Vault documents (company/project) have no draft/posted lifecycle — always deletable.
  if (!VAULT_ENTITY_TYPES.has(attachment.entityType) && !parentIsDraft) {
    throw new AppError('CONFLICT', 'Attachments can only be deleted while the document is draft.', {
      layer: 'service',
    });
  }
  await getStorage().delete(attachment.storageKey).catch(() => undefined);
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await query(`DELETE FROM attachments WHERE id = $1`, [id], client);
    },
  );
}

// ---------- vault document updates ----------

export async function updateAttachment(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
): Promise<AttachmentView> {
  uuid(id, 'id');
  const allowed = new Set(['title', 'category', 'folderId', 'fileName']);
  const unknownKeys = Object.keys(changes).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const existing = await query<{ entityType: string; entityId: string; docKind: string | null }>(
    `SELECT entity_type AS "entityType", entity_id AS "entityId", doc_kind AS "docKind"
       FROM attachments WHERE id = $1 AND company_id = $2`,
    [id, companyId],
  );
  const attachment = existing.rows[0];
  if (!attachment) {
    throw new AppError('NOT_FOUND', 'The attachment was not found.', { layer: 'repository/SQL' });
  }

  const assignments: string[] = [];
  const params: unknown[] = [id, companyId];
  if (changes.title !== undefined) {
    params.push(optionalTitle(changes.title));
    assignments.push(`title = $${params.length}`);
  }
  if (changes.category !== undefined) {
    const category =
      typeof changes.category === 'string' && changes.category.trim()
        ? changes.category.trim().slice(0, 60)
        : null;
    params.push(category);
    assignments.push(`category = $${params.length}`);
  }
  if (changes.fileName !== undefined) {
    if (typeof changes.fileName !== 'string' || !changes.fileName.trim() || changes.fileName.trim().length > 500) {
      throw new AppError('VALIDATION_ERROR', 'fileName must be a non-empty string up to 500 chars.', {
        layer: 'route/validation',
      });
    }
    params.push(changes.fileName.trim());
    assignments.push(`file_name = $${params.length}`);
  }
  if (changes.folderId !== undefined) {
    if (changes.folderId === null || changes.folderId === 'none' || changes.folderId === '') {
      params.push(null);
      assignments.push(`folder_id = $${params.length}`);
    } else {
      const folderId = uuid(changes.folderId, 'folderId');
      await assertFolderScope(
        companyId,
        folderId,
        attachment.entityType,
        attachment.entityId,
        attachment.docKind,
      );
      params.push(folderId);
      assignments.push(`folder_id = $${params.length}`);
    }
  }
  if (assignments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported attachment fields were provided.', {
      layer: 'route/validation',
    });
  }
  const result = await query<AttachmentView>(
    `UPDATE attachments SET ${assignments.join(', ')}
      WHERE id = $1 AND company_id = $2 RETURNING ${attachmentColumns}`,
    params,
  );
  const updated = result.rows[0];
  if (!updated) {
    throw new AppError('NOT_FOUND', 'The attachment was not found.', { layer: 'repository/SQL' });
  }
  return updated;
}

// ---------- document folders ----------

export interface DocumentFolderView {
  id: string;
  companyId: string;
  parentId: string | null;
  projectId: string | null;
  projectName: string | null;
  name: string;
  docKind: string;
  docCount: number;
  createdAt: unknown;
  updatedAt: unknown;
}

const folderColumns = `f.id, f.company_id AS "companyId", f.parent_id AS "parentId",
  f.project_id AS "projectId", p.name AS "projectName", f.name,
  f.doc_kind AS "docKind",
  (SELECT count(*)::int FROM attachments a WHERE a.folder_id = f.id) AS "docCount",
  f.created_at AS "createdAt", f.updated_at AS "updatedAt"`;

export async function listDocumentFolders(companyId: string): Promise<DocumentFolderView[]> {
  const result = await query<DocumentFolderView>(
    `SELECT ${folderColumns}
       FROM document_folders f
       LEFT JOIN projects p ON p.id = f.project_id
      WHERE f.company_id = $1
      ORDER BY f.name, f.id`,
    [companyId],
  );
  return result.rows;
}

function folderName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
  }
  const name = value.trim();
  if (name.length > 120) {
    throw new AppError('VALIDATION_ERROR', 'name is too long (max 120 characters).', {
      layer: 'route/validation',
    });
  }
  return name;
}

async function getFolderScope(
  companyId: string,
  folderId: string,
): Promise<{ id: string; parentId: string | null; projectId: string | null; docKind: string }> {
  const result = await query<{ id: string; parentId: string | null; projectId: string | null; docKind: string }>(
    `SELECT id, parent_id AS "parentId", project_id AS "projectId", doc_kind AS "docKind"
       FROM document_folders WHERE id = $1 AND company_id = $2`,
    [folderId, companyId],
  );
  const folder = result.rows[0];
  if (!folder) {
    throw new AppError('NOT_FOUND', 'The folder was not found.', { layer: 'repository/SQL' });
  }
  return folder;
}

export async function createDocumentFolder(
  companyId: string,
  input: Record<string, unknown>,
): Promise<DocumentFolderView> {
  const name = folderName(input.name);
  const parentId =
    input.parentId === undefined || input.parentId === null || input.parentId === ''
      ? null
      : uuid(input.parentId, 'parentId');
  let projectId: string | null = null;
  let docKind = 'vault';
  if (parentId) {
    const parent = await getFolderScope(companyId, parentId);
    projectId = parent.projectId;
    docKind = parent.docKind;
  } else {
    if (input.projectId !== undefined && input.projectId !== null && input.projectId !== '') {
      projectId = uuid(input.projectId, 'projectId');
      const project = await query<{ id: string }>(
        `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
        [projectId, companyId],
      );
      if (!project.rows[0]) {
        throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
      }
    }
    const requested = parseDocKind(input.docKind) ?? 'vault';
    if (projectId && requested !== 'vault') {
      throw new AppError('VALIDATION_ERROR', 'Project folders always belong to the vault.', {
        layer: 'route/validation',
      });
    }
    docKind = requested;
  }
  const inserted = await query<{ id: string }>(
    `INSERT INTO document_folders (company_id, parent_id, project_id, name, doc_kind)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [companyId, parentId, projectId, name, docKind],
  );
  const created = inserted.rows[0];
  if (!created) {
    throw new AppError('INTERNAL', 'The folder could not be created.', { layer: 'repository/SQL' });
  }
  const full = await query<DocumentFolderView>(
    `SELECT ${folderColumns}
       FROM document_folders f
       LEFT JOIN projects p ON p.id = f.project_id
      WHERE f.id = $1`,
    [created.id],
  );
  const folder = full.rows[0];
  if (!folder) {
    throw new AppError('INTERNAL', 'The folder could not be created.', { layer: 'repository/SQL' });
  }
  return folder;
}

export async function patchDocumentFolder(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
): Promise<DocumentFolderView> {
  uuid(id, 'id');
  const allowed = new Set(['name', 'parentId']);
  const unknownKeys = Object.keys(changes).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const folder = await getFolderScope(companyId, id);

  const assignments: string[] = [];
  const params: unknown[] = [id, companyId];
  if (changes.name !== undefined) {
    params.push(folderName(changes.name));
    assignments.push(`name = $${params.length}`);
  }
  if (changes.parentId !== undefined) {
    let newParentId: string | null = null;
    if (changes.parentId !== null && changes.parentId !== '') {
      newParentId = uuid(changes.parentId, 'parentId');
      if (newParentId === id) {
        throw new AppError('VALIDATION_ERROR', 'A folder cannot be its own parent.', {
          layer: 'route/validation',
        });
      }
      const parent = await getFolderScope(companyId, newParentId);
      if ((parent.projectId ?? null) !== (folder.projectId ?? null)) {
        throw new AppError('VALIDATION_ERROR', 'Folders can only move within the same scope.', {
          layer: 'route/validation',
        });
      }
      if ((parent.docKind ?? 'vault') !== (folder.docKind ?? 'vault')) {
        throw new AppError('VALIDATION_ERROR', 'Folders can only move within the same vault section.', {
          layer: 'route/validation',
        });
      }
      // Walk ancestors of the new parent — moving under a descendant would cycle.
      let cursor: string | null = parent.parentId;
      let hops = 0;
      while (cursor && hops < 100) {
        if (cursor === id) {
          throw new AppError('VALIDATION_ERROR', 'A folder cannot be moved into its own subfolder.', {
            layer: 'route/validation',
          });
        }
        const ancestor = await query<{ parentId: string | null }>(
          `SELECT parent_id AS "parentId" FROM document_folders WHERE id = $1 AND company_id = $2`,
          [cursor, companyId],
        );
        cursor = ancestor.rows[0]?.parentId ?? null;
        hops += 1;
      }
    }
    params.push(newParentId);
    assignments.push(`parent_id = $${params.length}`);
  }
  if (assignments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported folder fields were provided.', {
      layer: 'route/validation',
    });
  }
  await query(
    `UPDATE document_folders SET ${assignments.join(', ')}, updated_at = now()
      WHERE id = $1 AND company_id = $2`,
    params,
  );
  const full = await query<DocumentFolderView>(
    `SELECT ${folderColumns}
       FROM document_folders f
       LEFT JOIN projects p ON p.id = f.project_id
      WHERE f.id = $1`,
    [id],
  );
  const updated = full.rows[0];
  if (!updated) {
    throw new AppError('NOT_FOUND', 'The folder was not found.', { layer: 'repository/SQL' });
  }
  return updated;
}

export async function deleteDocumentFolder(companyId: string, id: string): Promise<void> {
  uuid(id, 'id');
  const result = await query<{ id: string }>(
    `DELETE FROM document_folders WHERE id = $1 AND company_id = $2 RETURNING id`,
    [id, companyId],
  );
  if (!result.rows[0]) {
    throw new AppError('NOT_FOUND', 'The folder was not found.', { layer: 'repository/SQL' });
  }
}

// ---------- receipts search ----------

export interface ReceiptFilters {
  entityType?: string;
  from?: string;
  to?: string;
  minAmount?: string;
  maxAmount?: string;
  contactId?: string;
  projectId?: string;
  siteId?: string;
  q?: string;
}

export function parseReceiptQuery(input: Record<string, unknown>): {
  filters: ReceiptFilters;
  limit: number;
} {
  const filters: ReceiptFilters = {};
  if (input.entityType !== undefined && input.entityType !== '') {
    if (
      typeof input.entityType !== 'string' ||
      !SEARCHABLE_ENTITY_TYPES.includes(input.entityType)
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        `entityType must be one of: ${SEARCHABLE_ENTITY_TYPES.join(', ')}.`,
        { layer: 'route/validation' },
      );
    }
    filters.entityType = input.entityType;
  }
  for (const key of ['from', 'to'] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && value !== '') {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new AppError('VALIDATION_ERROR', `${key} must be an ISO date.`, {
          layer: 'route/validation',
        });
      }
      filters[key] = value;
    }
  }
  for (const key of ['minAmount', 'maxAmount'] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && value !== '') {
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new AppError('VALIDATION_ERROR', `${key} must be a non-negative number.`, {
          layer: 'route/validation',
        });
      }
      filters[key] = String(amount);
    }
  }
  for (const key of ['contactId', 'projectId', 'siteId'] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && value !== '') {
      filters[key] = uuid(value, key);
    }
  }
  if (input.q !== undefined && input.q !== '') {
    if (typeof input.q !== 'string' || input.q.length > 200) {
      throw new AppError('VALIDATION_ERROR', 'q must be a string up to 200 chars.', {
        layer: 'route/validation',
      });
    }
    const q = input.q.trim();
    if (q) filters.q = q;
  }
  const limit = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 200.', {
      layer: 'route/validation',
    });
  }
  return { filters, limit };
}

interface ReceiptRow {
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

// Document types that appear in the receipts library search. Each needs a
// UNION branch below supplying documentNumber/documentDate/party/amount.
const SEARCHABLE_ENTITY_TYPES: readonly string[] = [
  'invoice',
  'bill',
  'expense',
  'cash_voucher',
  'payment',
  'bank_transfer',
  'payroll_run',
  'cash_requirement',
  'salary_advance',
] as const;

// Entity types with a contact_id — the only ones a contactId filter can match.
const CONTACT_LINKED_TYPES = new Set(['invoice', 'bill', 'expense', 'payment']);

export async function searchReceipts(
  companyId: string,
  filters: ReceiptFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ receipts: ReceiptRow[]; nextCursor: string | null }> {
  let wanted = filters.entityType
    ? [filters.entityType]
    : [...SEARCHABLE_ENTITY_TYPES];
  // Only contact-linked documents can match a contactId filter.
  if (filters.contactId) {
    wanted = wanted.filter((t) => CONTACT_LINKED_TYPES.has(t));
  }
  const branches: string[] = [];
  const values: unknown[] = [companyId];
  const bind = (v: unknown) => `$${values.push(v)}`;

  const commonConds: string[] = [];
  if (filters.from) commonConds.push(`doc_date >= ${bind(filters.from)}::date`);
  if (filters.to) commonConds.push(`doc_date <= ${bind(filters.to)}::date`);
  if (filters.minAmount) commonConds.push(`amount >= ${bind(filters.minAmount)}::numeric`);
  if (filters.maxAmount) commonConds.push(`amount <= ${bind(filters.maxAmount)}::numeric`);
  if (filters.projectId) commonConds.push(`project_id = ${bind(filters.projectId)}::uuid`);
  if (filters.siteId) commonConds.push(`site_id = ${bind(filters.siteId)}::uuid`);
  const common = commonConds.length ? `AND ${commonConds.join(' AND ')}` : '';
  const qCond = filters.q ? bind(`%${filters.q}%`) : null;

  const contactCond = filters.contactId ? bind(filters.contactId) : null;

  if (wanted.includes('invoice')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'invoice' AS "entityType", i.id AS "entityId",
             i.number AS "documentNumber", i.issue_date::text AS "documentDate",
             c.name AS party, i.total::text AS amount,
             i.project_id AS "projectId", p.name AS "projectName",
             i.site_id AS "siteId", s.name AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN invoices i ON i.id = a.entity_id
        LEFT JOIN contacts c ON c.id = i.contact_id
        LEFT JOIN projects p ON p.id = i.project_id
        LEFT JOIN sites s ON s.id = i.site_id
       WHERE a.company_id = $1 AND a.entity_type = 'invoice'
         ${contactCond ? `AND i.contact_id = ${contactCond}::uuid` : ''}
         ${qCond ? `AND (i.number ILIKE ${qCond} OR c.name ILIKE ${qCond} OR i.notes ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'i.issue_date').replaceAll('amount', 'i.total').replaceAll('project_id', 'i.project_id').replaceAll('site_id', 'i.site_id')}`);
  }
  if (wanted.includes('bill')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'bill' AS "entityType", b.id AS "entityId",
             b.number AS "documentNumber", b.bill_date::text AS "documentDate",
             c.name AS party, b.total::text AS amount,
             b.project_id AS "projectId", p.name AS "projectName",
             b.site_id AS "siteId", s.name AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN bills b ON b.id = a.entity_id
        LEFT JOIN contacts c ON c.id = b.contact_id
        LEFT JOIN projects p ON p.id = b.project_id
        LEFT JOIN sites s ON s.id = b.site_id
       WHERE a.company_id = $1 AND a.entity_type = 'bill'
         ${contactCond ? `AND b.contact_id = ${contactCond}::uuid` : ''}
         ${qCond ? `AND (b.number ILIKE ${qCond} OR b.supplier_bill_no ILIKE ${qCond} OR c.name ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'b.bill_date').replaceAll('amount', 'b.total').replaceAll('project_id', 'b.project_id').replaceAll('site_id', 'b.site_id')}`);
  }
  if (wanted.includes('expense')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'expense' AS "entityType", e.id AS "entityId",
             e.number AS "documentNumber", e.expense_date::text AS "documentDate",
             COALESCE(e.payee_name, c.name) AS party, e.total::text AS amount,
             e.project_id AS "projectId", p.name AS "projectName",
             e.site_id AS "siteId", s.name AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN expenses e ON e.id = a.entity_id
        LEFT JOIN contacts c ON c.id = e.payee_contact_id
        LEFT JOIN projects p ON p.id = e.project_id
        LEFT JOIN sites s ON s.id = e.site_id
       WHERE a.company_id = $1 AND a.entity_type = 'expense'
         ${contactCond ? `AND e.payee_contact_id = ${contactCond}::uuid` : ''}
         ${qCond ? `AND (e.number ILIKE ${qCond} OR e.payee_name ILIKE ${qCond} OR e.reference ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'e.expense_date').replaceAll('amount', 'e.total').replaceAll('project_id', 'e.project_id').replaceAll('site_id', 'e.site_id')}`);
  }
  if (wanted.includes('cash_voucher')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'cash_voucher' AS "entityType", v.id AS "entityId",
             v.voucher_no AS "documentNumber", v.voucher_date::text AS "documentDate",
             v.payee_name AS party, v.amount::text AS amount,
             v.project_id AS "projectId", p.name AS "projectName",
             v.site_id AS "siteId", s.name AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN cash_vouchers v ON v.id = a.entity_id
        LEFT JOIN projects p ON p.id = v.project_id
        LEFT JOIN sites s ON s.id = v.site_id
       WHERE a.company_id = $1 AND a.entity_type = 'cash_voucher'
         ${qCond ? `AND (v.voucher_no ILIKE ${qCond} OR v.payee_name ILIKE ${qCond} OR v.purpose ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'v.voucher_date').replaceAll('amount', 'v.amount').replaceAll('project_id', 'v.project_id').replaceAll('site_id', 'v.site_id')}`);
  }
  if (wanted.includes('payment')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'payment' AS "entityType", p.id AS "entityId",
             p.number AS "documentNumber", p.payment_date::text AS "documentDate",
             c.name AS party, p.amount::text AS amount,
             NULL::uuid AS "projectId", NULL::text AS "projectName",
             NULL::uuid AS "siteId", NULL::text AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN payments p ON p.id = a.entity_id
        LEFT JOIN contacts c ON c.id = p.contact_id
       WHERE a.company_id = $1 AND a.entity_type = 'payment'
         ${contactCond ? `AND p.contact_id = ${contactCond}::uuid` : ''}
         ${qCond ? `AND (p.number ILIKE ${qCond} OR c.name ILIKE ${qCond} OR p.reference ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'p.payment_date').replaceAll('amount', 'p.amount').replaceAll('project_id', 'NULL').replaceAll('site_id', 'NULL')}`);
  }
  if (wanted.includes('bank_transfer')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'bank_transfer' AS "entityType", t.id AS "entityId",
             t.number AS "documentNumber", t.transfer_date::text AS "documentDate",
             NULL::text AS party, t.amount::text AS amount,
             NULL::uuid AS "projectId", NULL::text AS "projectName",
             NULL::uuid AS "siteId", NULL::text AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN bank_transfers t ON t.id = a.entity_id
       WHERE a.company_id = $1 AND a.entity_type = 'bank_transfer'
         ${qCond ? `AND (t.number ILIKE ${qCond} OR t.reference ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 't.transfer_date').replaceAll('amount', 't.amount').replaceAll('project_id', 'NULL').replaceAll('site_id', 'NULL')}`);
  }
  if (wanted.includes('payroll_run')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'payroll_run' AS "entityType", r.id AS "entityId",
             r.number AS "documentNumber", r.pay_date::text AS "documentDate",
             NULL::text AS party, r.net_total::text AS amount,
             NULL::uuid AS "projectId", NULL::text AS "projectName",
             NULL::uuid AS "siteId", NULL::text AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN payroll_runs r ON r.id = a.entity_id
       WHERE a.company_id = $1 AND a.entity_type = 'payroll_run'
         ${qCond ? `AND (r.number ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'r.pay_date').replaceAll('amount', 'r.net_total').replaceAll('project_id', 'NULL').replaceAll('site_id', 'NULL')}`);
  }
  if (wanted.includes('cash_requirement')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'cash_requirement' AS "entityType", q.id AS "entityId",
             q.requirement_no AS "documentNumber", q.created_at::date::text AS "documentDate",
             q.requester_name AS party, q.amount::text AS amount,
             q.project_id AS "projectId", p.name AS "projectName",
             q.site_id AS "siteId", s.name AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN cash_requirements q ON q.id = a.entity_id
        LEFT JOIN projects p ON p.id = q.project_id
        LEFT JOIN sites s ON s.id = q.site_id
       WHERE a.company_id = $1 AND a.entity_type = 'cash_requirement'
         ${qCond ? `AND (q.requirement_no ILIKE ${qCond} OR q.purpose ILIKE ${qCond} OR q.requester_name ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'q.created_at::date').replaceAll('amount', 'q.amount').replaceAll('project_id', 'q.project_id').replaceAll('site_id', 'q.site_id')}`);
  }
  if (wanted.includes('salary_advance')) {
    branches.push(`
      SELECT a.id AS "attachmentId", 'salary_advance' AS "entityType", sa.id AS "entityId",
             'ADV-' || substr(sa.id::text, 1, 8) AS "documentNumber",
             sa.advance_date::text AS "documentDate",
             e.full_name AS party, sa.amount::text AS amount,
             NULL::uuid AS "projectId", NULL::text AS "projectName",
             NULL::uuid AS "siteId", NULL::text AS "siteName",
             a.file_name AS "fileName", a.mime_type AS "mimeType",
             (a.mime_type LIKE 'image/%') AS thumbnail
        FROM attachments a
        JOIN salary_advances sa ON sa.id = a.entity_id
        LEFT JOIN employees e ON e.id = sa.employee_id
       WHERE a.company_id = $1 AND a.entity_type = 'salary_advance'
         ${qCond ? `AND (e.full_name ILIKE ${qCond} OR sa.reason ILIKE ${qCond})` : ''}
         ${common.replaceAll('doc_date', 'sa.advance_date').replaceAll('amount', 'sa.amount').replaceAll('project_id', 'NULL').replaceAll('site_id', 'NULL')}`);
  }

  if (branches.length === 0) {
    return { receipts: [], nextCursor: null };
  }

  let cursorClause = '';
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    const dateIdx = values.push(cursor.createdAt);
    const idIdx = values.push(cursor.id);
    cursorClause = `WHERE ("documentDate"::date, "attachmentId"::uuid) < ($${dateIdx}::date, $${idIdx}::uuid)`;
  }
  values.push(limit + 1);
  const sql = `SELECT * FROM (${branches.join(' UNION ALL ')}) receipts
               ${cursorClause}
               ORDER BY "documentDate" DESC, "attachmentId" DESC
               LIMIT $${values.length}`;
  const result = await query<ReceiptRow>(sql, values);
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodeCursor({ createdAt: last.documentDate, id: last.attachmentId })
      : null;
  return { receipts: page, nextCursor };
}
