import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor } from '../../pagination.js';
import { postJournal, reverseJournal } from '../../lib/posting.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  deleteDraftRecord,
  getDocPrefixes,
  insertDocumentItems,
  ledgerAmount,
  nextDocNumber,
  optionalText,
  optionalUuid,
  parseCurrency,
  parseDate,
  parseDocItems,
  parseExchangeRate,
  requireUuid,
  round2,
  totalsOf,
  validateDocRefs,
  type NormalizedItem,
} from '../sales/common.js';

export interface InvoiceItemView {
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
  incomeAccountId: string | null;
  incomeAccountCode?: string | null;
  incomeAccountName?: string | null;
}

export interface InvoiceView {
  id: string;
  companyId: string;
  number: string;
  contactId: string;
  contactName?: string | null;
  projectId: string | null;
  projectName?: string | null;
  siteId: string | null;
  siteName?: string | null;
  quotationId: string | null;
  issueDate: string;
  dueDate: string;
  status: string;
  currency: string;
  exchangeRate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  balance: string;
  notes: string | null;
  terms: string | null;
  journalEntryId: string | null;
  voidReason: string | null;
  items?: InvoiceItemView[];
  createdAt: unknown;
  updatedAt: unknown;
}

const invoiceColumns = `i.id, i.company_id AS "companyId", i.number, i.contact_id AS "contactId",
  c.name AS "contactName", i.project_id AS "projectId", p.name AS "projectName",
  i.site_id AS "siteId", s.name AS "siteName",
  i.quotation_id AS "quotationId", i.issue_date::text AS "issueDate",
  i.due_date::text AS "dueDate", i.status, i.currency,
  i.exchange_rate::text AS "exchangeRate",
  i.subtotal::text AS subtotal, i.tax_total::text AS "taxTotal", i.total::text AS total,
  i.amount_paid::text AS "amountPaid",
  (i.total - i.amount_paid)::text AS balance,
  i.notes, i.terms, i.journal_entry_id AS "journalEntryId",
  i.void_reason AS "voidReason",
  i.created_at AS "createdAt", i.updated_at AS "updatedAt"`;

const itemColumns = `l.id, l.line_no AS "lineNo", l.description, l.quantity::text AS quantity,
  l.unit, l.unit_price::text AS "unitPrice", l.tax_rate::text AS "taxRate",
  l.line_subtotal::text AS "lineSubtotal", l.line_tax::text AS "lineTax",
  l.line_total::text AS "lineTotal", l.income_account_id AS "incomeAccountId",
  a.code AS "incomeAccountCode", a.name AS "incomeAccountName"`;

const invoiceStatuses = new Set(['draft', 'posted', 'partially_paid', 'paid', 'void']);

export function parseInvoiceQuery(input: Record<string, unknown>) {
  const filters: {
    status?: string;
    contactId?: string;
    projectId?: string;
    siteId?: string;
    from?: string;
    to?: string;
    q?: string;
  } = {};
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !invoiceStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid invoice status.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
  }
  const contactId = optionalUuid(input.contactId, 'contactId');
  const projectId = optionalUuid(input.projectId, 'projectId');
  const siteId = optionalUuid(input.siteId, 'siteId');
  if (contactId) filters.contactId = contactId;
  if (projectId) filters.projectId = projectId;
  if (siteId) filters.siteId = siteId;
  if (input.from !== undefined && input.from !== null && input.from !== '') {
    filters.from = parseDate(input.from, 'from', true);
  }
  if (input.to !== undefined && input.to !== null && input.to !== '') {
    filters.to = parseDate(input.to, 'to', true);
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
  const limit = input.limit === undefined ? 100 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 500.', {
      layer: 'route/validation',
    });
  }
  return { filters, limit };
}

export async function listInvoices(
  companyId: string,
  filters: ReturnType<typeof parseInvoiceQuery>['filters'],
  limit: number,
  cursorValue: unknown,
): Promise<{ invoices: InvoiceView[]; nextCursor: string | null }> {
  const conditions = ['i.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`i.status = $${values.length}`);
  }
  if (filters.contactId) {
    values.push(filters.contactId);
    conditions.push(`i.contact_id = $${values.length}::uuid`);
  }
  if (filters.projectId) {
    values.push(filters.projectId);
    conditions.push(`i.project_id = $${values.length}::uuid`);
  }
  if (filters.siteId) {
    values.push(filters.siteId);
    conditions.push(`i.site_id = $${values.length}::uuid`);
  }
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`i.issue_date >= $${values.length}::date`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`i.issue_date <= $${values.length}::date`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(`(i.number ILIKE $${values.length} OR c.name ILIKE $${values.length})`);
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(i.issue_date, i.id) < ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<InvoiceView>(
    `SELECT ${invoiceColumns}
       FROM invoices i JOIN contacts c ON c.id = i.contact_id
       LEFT JOIN projects p ON p.id = i.project_id
       LEFT JOIN sites s ON s.id = i.site_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY i.issue_date DESC, i.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1) as { issueDate: string; id: string } | undefined;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.issueDate, id: last.id }) : null;
  return { invoices: page, nextCursor };
}

export async function getInvoice(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<InvoiceView> {
  requireUuid(id, 'id');
  const result = await query<InvoiceView>(
    `SELECT ${invoiceColumns} FROM invoices i
       JOIN contacts c ON c.id = i.contact_id
       LEFT JOIN projects p ON p.id = i.project_id
       LEFT JOIN sites s ON s.id = i.site_id
      WHERE i.id = $1 AND i.company_id = $2`,
    [id, companyId],
    executor,
  );
  const invoice = result.rows[0];
  if (!invoice) {
    throw new AppError('NOT_FOUND', 'The invoice was not found.', { layer: 'repository/SQL' });
  }
  const items = await query<InvoiceItemView>(
    `SELECT ${itemColumns} FROM invoice_items l
       LEFT JOIN accounts a ON a.id = l.income_account_id
      WHERE l.invoice_id = $1 ORDER BY l.line_no`,
    [id],
    executor,
  );
  return { ...invoice, items: items.rows };
}

interface InvoiceInput {
  contactId: string;
  projectId: string | null;
  siteId: string | null;
  quotationId: string | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  exchangeRate: string;
  notes: string | null;
  terms: string | null;
  items: NormalizedItem[];
  totals: { subtotal: string; taxTotal: string; total: string };
}

function parseInvoiceBody(body: Record<string, unknown>): InvoiceInput {
  const issueDate = parseDate(body.issueDate ?? body.issue_date, 'issueDate', true);
  const dueDate = parseDate(body.dueDate ?? body.due_date, 'dueDate', true);
  if (dueDate < issueDate) {
    throw new AppError('VALIDATION_ERROR', 'dueDate cannot be before issueDate.', {
      layer: 'route/validation',
    });
  }
  const items = parseDocItems(body.items, { accountField: 'income' });
  return {
    contactId: requireUuid(body.contactId ?? body.contact_id, 'contactId'),
    projectId: optionalUuid(body.projectId ?? body.project_id, 'projectId'),
    siteId: optionalUuid(body.siteId ?? body.site_id, 'siteId'),
    quotationId: optionalUuid(body.quotationId ?? body.quotation_id, 'quotationId'),
    issueDate,
    dueDate,
    currency: parseCurrency(body.currency),
    exchangeRate: parseExchangeRate(body.exchangeRate ?? body.exchange_rate),
    notes: optionalText(body.notes, 'notes', 4000),
    terms: optionalText(body.terms, 'terms', 4000),
    items,
    totals: totalsOf(items),
  };
}

async function validateIncomeAccounts(
  executor: Queryable,
  companyId: string,
  items: NormalizedItem[],
): Promise<void> {
  const ids = [...new Set(items.map((i) => i.accountId).filter((v): v is string => !!v))];
  if (ids.length === 0) return;
  const found = await query<{ id: string; type: string; isActive: boolean }>(
    `SELECT id, type, is_active AS "isActive" FROM accounts
      WHERE company_id = $1 AND id = ANY($2::uuid[])`,
    [companyId, ids],
    executor,
  );
  const byId = new Map(found.rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const account = byId.get(id);
    if (!account) {
      throw new AppError('NOT_FOUND', 'An income account on the items was not found.', {
        layer: 'repository/SQL',
      });
    }
    if (account.type !== 'income' || !account.isActive) {
      throw new AppError('VALIDATION_ERROR', 'Income accounts must be active income accounts.', {
        layer: 'service',
      });
    }
  }
}

async function insertInvoiceRow(
  executor: Queryable,
  companyId: string,
  input: InvoiceInput,
  userId: string,
  quotationId: string | null,
): Promise<string> {
  await validateDocRefs(executor, companyId, input);
  if (input.quotationId) {
    const quotation = await query<{ id: string }>(
      `SELECT id FROM quotations WHERE id = $1 AND company_id = $2`,
      [input.quotationId, companyId],
      executor,
    );
    if (!quotation.rows[0]) {
      throw new AppError('NOT_FOUND', 'The quotation was not found.', { layer: 'repository/SQL' });
    }
  }
  await validateIncomeAccounts(executor, companyId, input.items);
  const inserted = await query<{ id: string }>(
    `INSERT INTO invoices
       (company_id, number, contact_id, project_id, site_id, quotation_id,
        issue_date, due_date, status, currency, exchange_rate, subtotal,
        tax_total, total, notes, terms, created_by)
     VALUES ($1, 'DRAFT-' || gen_random_uuid()::text, $2, $3, $4, $5,
             $6::date, $7::date, 'draft', $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      companyId,
      input.contactId,
      input.projectId,
      input.siteId,
      quotationId ?? input.quotationId,
      input.issueDate,
      input.dueDate,
      input.currency,
      input.exchangeRate,
      input.totals.subtotal,
      input.totals.taxTotal,
      input.totals.total,
      input.notes,
      input.terms,
      userId,
    ],
    executor,
  );
  const id = inserted.rows[0]?.id;
  if (!id) {
    throw new AppError('INTERNAL', 'The invoice could not be created.', {
      layer: 'repository/SQL',
    });
  }
  await insertDocumentItems(executor, 'invoice_items', 'invoice_id', id, companyId, input.items);
  return id;
}

export async function createInvoice(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<InvoiceView> {
  const input = parseInvoiceBody(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const id = await insertInvoiceRow(client, companyId, input, metadata.actorUserId, null);
      return getInvoice(companyId, id, client);
    },
  );
}

export async function createInvoiceFromQuotation(
  executor: Queryable,
  companyId: string,
  quotationId: string,
  userId: string,
): Promise<{ id: string }> {
  const quotation = await query<{
    contactId: string;
    projectId: string | null;
    siteId: string | null;
    issueDate: string;
    validUntil: string | null;
    currency: string;
    exchangeRate: string;
    notes: string | null;
    terms: string | null;
  }>(
    `SELECT contact_id AS "contactId", project_id AS "projectId",
            site_id AS "siteId", issue_date::text AS "issueDate",
            valid_until::text AS "validUntil", currency,
            exchange_rate::text AS "exchangeRate", notes, terms
       FROM quotations WHERE id = $1 AND company_id = $2`,
    [quotationId, companyId],
    executor,
  );
  const q = quotation.rows[0];
  if (!q) {
    throw new AppError('NOT_FOUND', 'The quotation was not found.', { layer: 'repository/SQL' });
  }
  const issueDate = q.issueDate;
  const dueDate = q.validUntil && q.validUntil >= issueDate ? q.validUntil : issueDate;
  const items = await query<NormalizedItem>(
    `SELECT line_no AS "lineNo", description, quantity::text AS quantity, unit,
            unit_price::text AS "unitPrice", tax_rate::text AS "taxRate",
            line_subtotal AS "lineSubtotal", line_tax AS "lineTax",
            line_total AS "lineTotal", NULL::uuid AS "accountId"
       FROM quotation_items WHERE quotation_id = $1 ORDER BY line_no`,
    [quotationId],
    executor,
  );
  const normalized: NormalizedItem[] = items.rows.map((row) => ({
    ...row,
    quantity: new Decimal(row.quantity).toFixed(4),
    unitPrice: row.unitPrice,
    taxRate: row.taxRate,
    lineSubtotal: row.lineSubtotal,
    lineTax: row.lineTax,
    lineTotal: row.lineTotal,
  }));
  const input: InvoiceInput = {
    contactId: q.contactId,
    projectId: q.projectId,
    siteId: q.siteId,
    quotationId,
    issueDate,
    dueDate,
    currency: q.currency,
    exchangeRate: q.exchangeRate,
    notes: q.notes,
    terms: q.terms,
    items: normalized,
    totals: totalsOf(normalized),
  };
  const id = await insertInvoiceRow(executor, companyId, input, userId, quotationId);
  return { id };
}

export async function patchInvoice(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<InvoiceView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM invoices WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The invoice was not found.', { layer: 'repository/SQL' });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft invoices can be edited.', {
          details: { status: row.status },
          layer: 'service',
        });
      }
      const current = await getInvoice(companyId, id, client);
      const merged = {
        ...current,
        ...changes,
        items: changes.items ?? current.items,
      } as Record<string, unknown>;
      const input = parseInvoiceBody(merged);
      await query(
        `UPDATE invoices SET contact_id=$3, project_id=$4, site_id=$5,
           issue_date=$6::date, due_date=$7::date, currency=$8, exchange_rate=$9,
           subtotal=$10, tax_total=$11, total=$12, notes=$13, terms=$14
         WHERE id=$1 AND company_id=$2`,
        [
          id,
          companyId,
          input.contactId,
          input.projectId,
          input.siteId,
          input.issueDate,
          input.dueDate,
          input.currency,
          input.exchangeRate,
          input.totals.subtotal,
          input.totals.taxTotal,
          input.totals.total,
          input.notes,
          input.terms,
        ],
        client,
      );
      await query(`DELETE FROM invoice_items WHERE invoice_id = $1`, [id], client);
      await insertDocumentItems(client, 'invoice_items', 'invoice_id', id, companyId, input.items);
      return getInvoice(companyId, id, client);
    },
  );
}

export async function postInvoice(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<InvoiceView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const locked = await query<{
        id: string;
        status: string;
        contactId: string;
        projectId: string | null;
        siteId: string | null;
        issueDate: string;
        total: string;
        taxTotal: string;
        exchangeRate: string;
      }>(
        `SELECT id, status, contact_id AS "contactId", project_id AS "projectId",
                site_id AS "siteId", issue_date::text AS "issueDate",
                total::text AS total, tax_total::text AS "taxTotal",
                exchange_rate::text AS "exchangeRate"
           FROM invoices WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const invoice = locked.rows[0];
      if (!invoice) {
        throw new AppError('NOT_FOUND', 'The invoice was not found.', { layer: 'repository/SQL' });
      }
      if (invoice.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft invoices can be posted.', {
          details: { status: invoice.status },
          layer: 'service',
        });
      }
      const rate = invoice.exchangeRate;
      const items = await query<{
        lineSubtotal: string;
        incomeAccountId: string | null;
      }>(
        `SELECT line_subtotal::text AS "lineSubtotal", income_account_id AS "incomeAccountId"
           FROM invoice_items WHERE invoice_id = $1 ORDER BY line_no`,
        [id],
        client,
      );
      const arAmount = ledgerAmount(invoice.total, rate);
      const vatAmount = ledgerAmount(invoice.taxTotal, rate);
      const credits: { amount: Decimal; line: Record<string, unknown> }[] = [];
      for (const item of items.rows) {
        const amount = ledgerAmount(item.lineSubtotal, rate);
        if (new Decimal(amount).greaterThan(0)) {
          credits.push({
            amount: new Decimal(amount),
            line: {
              account: item.incomeAccountId ?? undefined,
              systemKey: item.incomeAccountId ? undefined : 'SALES',
              credit: amount,
              description: 'Invoice income',
            },
          });
        }
      }
      if (vatAmount !== '0.00' && new Decimal(vatAmount).greaterThan(0)) {
        credits.push({
          amount: new Decimal(vatAmount),
          line: {
            systemKey: 'VAT_OUTPUT',
            credit: vatAmount,
            description: 'VAT output',
          },
        });
      }
      const creditSum = credits.reduce((sum, c) => sum.plus(c.amount), new Decimal(0));
      const diff = new Decimal(arAmount).minus(creditSum);
      if (credits.length === 0 || !diff.isZero()) {
        if (credits.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'A zero-total invoice cannot be posted.', {
            layer: 'service',
          });
        }
        // absorb rounding residuals on the largest credit line
        credits.sort((a, b) => b.amount.comparedTo(a.amount));
        const adjusted = round2(credits[0]!.amount.plus(diff));
        if (new Decimal(adjusted).lessThanOrEqualTo(0)) {
          throw new AppError('UNBALANCED', 'Posting rounding could not be balanced.', {
            layer: 'service',
          });
        }
        credits[0]!.line.credit = adjusted;
        credits[0]!.amount = new Decimal(adjusted);
      }
      const posted = await postJournal(client, {
        companyId,
        date: invoice.issueDate,
        memo: `Invoice ${id}`,
        sourceType: 'invoice',
        sourceId: id,
        projectId: invoice.projectId,
        siteId: invoice.siteId,
        userId: metadata.actorUserId,
        lines: [
          {
            systemKey: 'AR',
            debit: arAmount,
            contactId: invoice.contactId,
            projectId: invoice.projectId,
            siteId: invoice.siteId,
            description: 'Invoice receivable',
          },
          ...credits.map((c) => ({
            ...c.line,
            contactId: invoice.contactId,
            projectId: invoice.projectId,
            siteId: invoice.siteId,
          })),
        ],
      });
      const prefixes = await getDocPrefixes(client, companyId);
      const number = await nextDocNumber(
        client,
        companyId,
        'invoice',
        prefixes.invoice,
        invoice.issueDate,
      );
      await query(
        `UPDATE invoices SET number = $3, status = 'posted', journal_entry_id = $4,
           updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, number, posted.entryId],
        client,
      );
      return getInvoice(companyId, id, client);
    },
  );
}

export async function voidInvoice(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<InvoiceView> {
  requireUuid(id, 'id');
  const reason = optionalText(body.reason, 'reason', 500);
  if (!reason) {
    throw new AppError('VALIDATION_ERROR', 'A cancellation reason is required.', {
      layer: 'route/validation',
    });
  }
  const reversalDate =
    body.date === undefined || body.date === null || body.date === ''
      ? new Date().toISOString().slice(0, 10)
      : parseDate(body.date, 'date', true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const locked = await query<{
        id: string;
        status: string;
        journalEntryId: string | null;
      }>(
        `SELECT id, status, journal_entry_id AS "journalEntryId"
           FROM invoices WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const invoice = locked.rows[0];
      if (!invoice) {
        throw new AppError('NOT_FOUND', 'The invoice was not found.', { layer: 'repository/SQL' });
      }
      if (!['posted', 'partially_paid', 'paid'].includes(invoice.status)) {
        throw new AppError('CONFLICT', 'Only posted invoices can be cancelled.', {
          details: { status: invoice.status },
          layer: 'service',
        });
      }
      const payments = await query<{ id: string }>(
        `SELECT p.id FROM payments p
           JOIN payment_allocations pa ON pa.payment_id = p.id
          WHERE pa.invoice_id = $1 AND p.company_id = $2 AND p.status = 'posted'
          LIMIT 1`,
        [id, companyId],
        client,
      );
      if (payments.rows[0]) {
        throw new AppError('CONFLICT', 'Cancel or unallocate the payments before cancelling this invoice.', {
          details: { paymentId: payments.rows[0].id },
          layer: 'service',
        });
      }
      if (invoice.journalEntryId) {
        await reverseJournal(client, invoice.journalEntryId, {
          date: reversalDate,
          reason,
          userId: metadata.actorUserId,
        });
      }
      await query(
        `UPDATE invoices SET status = 'void', void_reason = $3, voided_at = now(),
           updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, reason],
        client,
      );
      return getInvoice(companyId, id, client);
    },
  );
}

export async function deleteInvoice(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(id, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await query(
        `UPDATE quotations SET converted_invoice_id = NULL, status = 'accepted', updated_at = now()
          WHERE converted_invoice_id = $1 AND company_id = $2`,
        [id, companyId],
        client,
      );
      await deleteDraftRecord(client, {
        table: 'invoices',
        label: 'invoice',
        attachmentType: 'invoice',
        companyId,
        id,
      });
    },
  );
}
