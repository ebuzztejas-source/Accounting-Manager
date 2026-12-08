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

const ENTITY_TABLES: Record<string, { table: string; draftable: boolean }> = {
  invoice: { table: 'invoices', draftable: true },
  quotation: { table: 'quotations', draftable: true },
  bill: { table: 'bills', draftable: true },
  payment: { table: 'payments', draftable: false },
  expense: { table: 'expenses', draftable: true },
  cash_voucher: { table: 'cash_vouchers', draftable: true },
  journal_entry: { table: 'journal_entries', draftable: false },
  employee: { table: 'employees', draftable: false },
  bank_statement: { table: 'bank_statements', draftable: false },
  company: { table: 'companies', draftable: false },
};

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
  createdAt: unknown;
}

const attachmentColumns = `id, entity_type AS "entityType", entity_id AS "entityId",
  file_name AS "fileName", mime_type AS "mimeType", size_bytes::text AS "sizeBytes",
  checksum, category, created_at AS "createdAt"`;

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
  await assertEntityInCompany(undefined, companyId, entityType, entityId);
  const { key } = storageKeyFor(companyId, mimeType);
  await query(
    `INSERT INTO attachment_uploads
       (company_id, storage_key, entity_type, entity_id, file_name,
        mime_type, size_bytes, expires_at, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + ($8 || ' minutes')::interval, $9)`,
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
  }>(
    `SELECT id, entity_type AS "entityType", entity_id AS "entityId",
            file_name AS "fileName", mime_type AS "mimeType",
            size_bytes::text AS "sizeBytes", expires_at::text AS "expiresAt"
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
            mime_type, size_bytes, checksum, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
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
 * Server-side upload: the API receives the file bytes directly (no browser →
 * object-storage CORS dependency) and writes the object itself.
 */
export async function uploadAttachmentDirect(
  companyId: string,
  input: { entityType: string; entityId: string; fileName: string; mimeType: string; category?: string },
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
  const { key } = storageKeyFor(companyId, mimeType);
  await getStorage().put(key, file, mimeType);
  try {
    return await withTx(
      { requestId: metadata.requestId, userId: metadata.actorUserId },
      async (client) => {
        const inserted = await query<AttachmentView>(
          `INSERT INTO attachments
             (company_id, entity_type, entity_id, storage_key, file_name,
              mime_type, size_bytes, checksum, category, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9)
           RETURNING ${attachmentColumns}`,
          [companyId, input.entityType, entityId, key, fileName, mimeType, file.length, category, metadata.actorUserId],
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
): Promise<AttachmentView[]> {
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (entityType !== undefined && entityType !== '') {
    if (typeof entityType !== 'string' || !ATTACHMENT_ENTITY_TYPES.has(entityType)) {
      throw new AppError('VALIDATION_ERROR', 'entityType is not supported.', {
        layer: 'route/validation',
      });
    }
    values.push(entityType);
    conditions.push(`entity_type = $${values.length}`);
  }
  if (entityId !== undefined && entityId !== '') {
    values.push(uuid(entityId, 'entityId'));
    conditions.push(`entity_id = $${values.length}::uuid`);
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
    parentIsDraft = parent.rows[0]?.status === 'draft';
  }
  // Company vault documents have no draft/posted lifecycle — always deletable.
  if (attachment.entityType !== 'company' && !parentIsDraft) {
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
      !['invoice', 'bill', 'expense', 'cash_voucher'].includes(input.entityType)
    ) {
      throw new AppError('VALIDATION_ERROR', 'entityType must be invoice, bill, expense or cash_voucher.', {
        layer: 'route/validation',
      });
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

export async function searchReceipts(
  companyId: string,
  filters: ReceiptFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ receipts: ReceiptRow[]; nextCursor: string | null }> {
  let wanted = filters.entityType
    ? [filters.entityType]
    : ['invoice', 'bill', 'expense', 'cash_voucher'];
  // vouchers have no contact link, so they can never match a contactId filter
  if (filters.contactId) wanted = wanted.filter((t) => t !== 'cash_voucher');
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
