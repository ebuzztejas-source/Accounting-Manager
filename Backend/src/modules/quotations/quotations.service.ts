import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createInvoiceFromQuotation,
  getInvoice,
} from '../invoices/invoices.service.js';
import {
  deleteDraftRecord,
  getDocPrefixes,
  insertDocumentItems,
  nextDocNumber,
  validateDocRefs,
  optionalText,
  optionalUuid,
  parseCurrency,
  parseDate,
  parseDocItems,
  parseExchangeRate,
  requireUuid,
  totalsOf,
  type NormalizedItem,
} from '../sales/common.js';

export interface QuotationView {
  id: string;
  companyId: string;
  number: string;
  contactId: string;
  contactName?: string | null;
  projectId: string | null;
  projectName?: string | null;
  siteId: string | null;
  siteName?: string | null;
  issueDate: string;
  validUntil: string | null;
  status: string;
  currency: string;
  exchangeRate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  terms: string | null;
  convertedInvoiceId: string | null;
  items?: QuotationItemView[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface QuotationItemView {
  id: string;
  lineNo: number;
  description: string;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  taxRate: string;
  lineSubtotal: string;
  lineTax: string;
  lineTotal: string;
}

const quotationColumns = `q.id, q.company_id AS "companyId", q.number, q.contact_id AS "contactId",
  c.name AS "contactName", q.project_id AS "projectId", p.name AS "projectName",
  q.site_id AS "siteId", s.name AS "siteName",
  q.issue_date::text AS "issueDate", q.valid_until::text AS "validUntil",
  q.status, q.currency, q.exchange_rate::text AS "exchangeRate",
  q.subtotal::text AS subtotal, q.tax_total::text AS "taxTotal", q.total::text AS total,
  q.notes, q.terms, q.converted_invoice_id AS "convertedInvoiceId",
  q.created_at AS "createdAt", q.updated_at AS "updatedAt"`;

const itemColumns = `id, line_no AS "lineNo", description, quantity::text AS quantity,
  unit, unit_price::text AS "unitPrice", tax_rate::text AS "taxRate",
  line_subtotal::text AS "lineSubtotal", line_tax::text AS "lineTax",
  line_total::text AS "lineTotal"`;

const quotationStatuses = new Set([
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'converted',
]);

export function parseQuotationQuery(input: Record<string, unknown>) {
  const filters: { status?: string; q?: string; year?: number } = {};
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !quotationStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid quotation status.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
  }
  if (input.q !== undefined) {
    if (typeof input.q !== 'string' || input.q.length > 200) {
      throw new AppError('VALIDATION_ERROR', 'q must be a string up to 200 chars.', {
        layer: 'route/validation',
      });
    }
    const q = input.q.trim();
    if (q) filters.q = q;
  }
  if (input.year !== undefined && input.year !== '' && input.year !== null) {
    const year = Number(input.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
        layer: 'route/validation',
      });
    }
    filters.year = year;
  }
  const limit = input.limit === undefined ? 100 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 500.', {
      layer: 'route/validation',
    });
  }
  return { filters, limit };
}

export async function listQuotations(
  companyId: string,
  filters: { status?: string; q?: string; year?: number },
  limit: number,
): Promise<QuotationView[]> {
  const conditions = ['q.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`q.status = $${values.length}`);
  }
  if (filters.year) {
    values.push(filters.year);
    conditions.push(`EXTRACT(YEAR FROM q.issue_date) = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(`(q.number ILIKE $${values.length} OR c.name ILIKE $${values.length})`);
  }
  values.push(limit);
  const result = await query<QuotationView>(
    `SELECT ${quotationColumns}
       FROM quotations q JOIN contacts c ON c.id = q.contact_id
       LEFT JOIN projects p ON p.id = q.project_id
       LEFT JOIN sites s ON s.id = q.site_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY q.created_at DESC, q.id DESC
      LIMIT $${values.length}`,
    values,
  );
  return result.rows;
}

interface DocInput {
  contactId: string;
  projectId: string | null;
  siteId: string | null;
  issueDate: string;
  validUntil: string | null;
  currency: string;
  exchangeRate: string;
  notes: string | null;
  terms: string | null;
  items: NormalizedItem[];
}

function parseDocBody(body: Record<string, unknown>, withValidUntil: boolean): DocInput {
  const issueDate = parseDate(body.issueDate ?? body.issue_date, 'issueDate', true);
  const validUntil = withValidUntil
    ? parseOptionalDate(body.validUntil ?? body.valid_until, 'validUntil')
    : null;
  return {
    contactId: requireUuid(body.contactId ?? body.contact_id, 'contactId'),
    projectId: optionalUuid(body.projectId ?? body.project_id, 'projectId'),
    siteId: optionalUuid(body.siteId ?? body.site_id, 'siteId'),
    issueDate,
    validUntil,
    currency: parseCurrency(body.currency),
    exchangeRate: parseExchangeRate(body.exchangeRate ?? body.exchange_rate),
    notes: optionalText(body.notes, 'notes', 4000),
    terms: optionalText(body.terms, 'terms', 4000),
    items: parseDocItems(body.items),
  };
}

function parseOptionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return parseDate(value, field, true);
}

export async function createQuotation(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<QuotationView> {
  const input = parseDocBody(body, true);
  const totals = totalsOf(input.items);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await validateDocRefs(client, companyId, input);
      const prefixes = await getDocPrefixes(client, companyId);
      const number = await nextDocNumber(
        client,
        companyId,
        'quotation',
        prefixes.quotation,
        input.issueDate,
      );
      const inserted = await query<QuotationView>(
        `INSERT INTO quotations
           (company_id, number, contact_id, project_id, site_id, issue_date,
            valid_until, status, currency, exchange_rate, subtotal, tax_total,
            total, notes, terms, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,'draft',$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id`,
        [
          companyId,
          number,
          input.contactId,
          input.projectId,
          input.siteId,
          input.issueDate,
          input.validUntil,
          input.currency,
          input.exchangeRate,
          totals.subtotal,
          totals.taxTotal,
          totals.total,
          input.notes,
          input.terms,
          metadata.actorUserId,
        ],
        client,
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The quotation could not be created.', {
          layer: 'repository/SQL',
        });
      }
      await insertDocumentItems(client, 'quotation_items', 'quotation_id', id, companyId, input.items);
      return getQuotation(companyId, id, client);
    },
  );
}

export async function getQuotation(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<QuotationView> {
  requireUuid(id, 'id');
  const result = await query<QuotationView>(
    `SELECT ${quotationColumns} FROM quotations q
       JOIN contacts c ON c.id = q.contact_id
       LEFT JOIN projects p ON p.id = q.project_id
       LEFT JOIN sites s ON s.id = q.site_id
      WHERE q.id = $1 AND q.company_id = $2`,
    [id, companyId],
    executor,
  );
  const quotation = result.rows[0];
  if (!quotation) {
    throw new AppError('NOT_FOUND', 'The quotation was not found.', { layer: 'repository/SQL' });
  }
  const items = await query<QuotationItemView>(
    `SELECT ${itemColumns} FROM quotation_items
      WHERE quotation_id = $1 ORDER BY line_no`,
    [id],
    executor,
  );
  return { ...quotation, items: items.rows };
}

export async function patchQuotation(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<QuotationView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM quotations WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The quotation was not found.', { layer: 'repository/SQL' });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft quotations can be edited.', {
          layer: 'service',
        });
      }
      const current = await getQuotation(companyId, id, client);
      const merged = { ...current, ...changes };
      const input = parseDocBody(merged as Record<string, unknown>, true);
      await validateDocRefs(client, companyId, input);
      const totals = totalsOf(input.items);
      await query(
        `UPDATE quotations SET contact_id=$3, project_id=$4, site_id=$5,
           issue_date=$6::date, valid_until=$7::date, currency=$8, exchange_rate=$9,
           subtotal=$10, tax_total=$11, total=$12, notes=$13, terms=$14
         WHERE id=$1 AND company_id=$2`,
        [
          id,
          companyId,
          input.contactId,
          input.projectId,
          input.siteId,
          input.issueDate,
          input.validUntil,
          input.currency,
          input.exchangeRate,
          totals.subtotal,
          totals.taxTotal,
          totals.total,
          input.notes,
          input.terms,
        ],
        client,
      );
      await query(`DELETE FROM quotation_items WHERE quotation_id = $1`, [id], client);
      await insertDocumentItems(client, 'quotation_items', 'quotation_id', id, companyId, input.items);
      return getQuotation(companyId, id, client);
    },
  );
}

async function transitionQuotation(
  companyId: string,
  id: string,
  fromStatuses: string[],
  toStatus: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<QuotationView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const result = await query<{ id: string }>(
        `UPDATE quotations SET status = $3, updated_at = now()
          WHERE id = $1 AND company_id = $2 AND status = ANY($4::text[])
          RETURNING id`,
        [id, companyId, toStatus, fromStatuses],
        client,
      );
      if (!result.rows[0]) {
        const exists = await query<{ status: string }>(
          `SELECT status FROM quotations WHERE id = $1 AND company_id = $2`,
          [id, companyId],
          client,
        );
        if (!exists.rows[0]) {
          throw new AppError('NOT_FOUND', 'The quotation was not found.', {
            layer: 'repository/SQL',
          });
        }
        throw new AppError('CONFLICT', `A ${exists.rows[0].status} quotation cannot be changed.`, {
          details: { status: exists.rows[0].status },
          layer: 'service',
        });
      }
      return getQuotation(companyId, id, client);
    },
  );
}

export function sendQuotation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
) {
  return transitionQuotation(companyId, id, ['draft'], 'sent', metadata);
}

export function acceptQuotation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
) {
  return transitionQuotation(companyId, id, ['draft', 'sent'], 'accepted', metadata);
}

export function rejectQuotation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
) {
  return transitionQuotation(companyId, id, ['draft', 'sent'], 'rejected', metadata);
}

export async function convertQuotation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<Record<string, unknown>> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const locked = await query<{
        status: string;
        convertedInvoiceId: string | null;
      }>(
        `SELECT status, converted_invoice_id AS "convertedInvoiceId"
           FROM quotations WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const quotation = locked.rows[0];
      if (!quotation) {
        throw new AppError('NOT_FOUND', 'The quotation was not found.', { layer: 'repository/SQL' });
      }
      if (quotation.convertedInvoiceId) {
        const existing = await getInvoice(companyId, quotation.convertedInvoiceId, client);
        return { invoice: existing, quotation: await getQuotation(companyId, id, client) };
      }
      if (!['sent', 'accepted'].includes(quotation.status)) {
        throw new AppError('CONFLICT', 'Only sent or accepted quotations can be converted.', {
          details: { status: quotation.status },
          layer: 'service',
        });
      }
      const invoice = await createInvoiceFromQuotation(client, companyId, id, metadata.actorUserId);
      await query(
        `UPDATE quotations SET status = 'converted', converted_invoice_id = $3, updated_at = now()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, invoice.id],
        client,
      );
      return {
        invoice: await getInvoice(companyId, invoice.id, client),
        quotation: await getQuotation(companyId, id, client),
      };
    },
  );
}

export async function deleteQuotation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(id, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    (client) =>
      deleteDraftRecord(client, {
        table: 'quotations',
        label: 'quotation',
        attachmentType: 'quotation',
        companyId,
        id,
      }),
  );
}
