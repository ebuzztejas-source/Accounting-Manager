import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor } from '../../pagination.js';
import { postJournal, reverseJournal } from '../../lib/posting.js';
import { getSettings } from '../companies/companies.service.js';
import { hasAttachment } from '../attachments/attachments.service.js';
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

export interface BillItemView {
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
  expenseAccountId: string | null;
  expenseAccountCode?: string | null;
  expenseAccountName?: string | null;
}

export interface BillView {
  id: string;
  companyId: string;
  number: string;
  supplierBillNo: string | null;
  contactId: string;
  contactName?: string | null;
  projectId: string | null;
  projectName?: string | null;
  siteId: string | null;
  siteName?: string | null;
  billDate: string;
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
  journalEntryId: string | null;
  voidReason: string | null;
  items?: BillItemView[];
  createdAt: unknown;
  updatedAt: unknown;
}

const billColumns = `b.id, b.company_id AS "companyId", b.number,
  b.supplier_bill_no AS "supplierBillNo", b.contact_id AS "contactId",
  c.name AS "contactName", b.project_id AS "projectId", p.name AS "projectName",
  b.site_id AS "siteId", s.name AS "siteName",
  b.bill_date::text AS "billDate", b.due_date::text AS "dueDate", b.status,
  b.currency, b.exchange_rate::text AS "exchangeRate",
  b.subtotal::text AS subtotal, b.tax_total::text AS "taxTotal", b.total::text AS total,
  b.amount_paid::text AS "amountPaid",
  (b.total - b.amount_paid)::text AS balance,
  b.notes, b.journal_entry_id AS "journalEntryId",
  b.void_reason AS "voidReason",
  b.created_at AS "createdAt", b.updated_at AS "updatedAt"`;

const itemColumns = `l.id, l.line_no AS "lineNo", l.description, l.quantity::text AS quantity,
  l.unit, l.unit_price::text AS "unitPrice", l.tax_rate::text AS "taxRate",
  l.line_subtotal::text AS "lineSubtotal", l.line_tax::text AS "lineTax",
  l.line_total::text AS "lineTotal", l.expense_account_id AS "expenseAccountId",
  a.code AS "expenseAccountCode", a.name AS "expenseAccountName"`;

const billStatuses = new Set(['draft', 'posted', 'partially_paid', 'paid', 'void']);

export function parseBillQuery(input: Record<string, unknown>) {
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
    if (typeof input.status !== 'string' || !billStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid bill status.', {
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

export async function listBills(
  companyId: string,
  filters: ReturnType<typeof parseBillQuery>['filters'],
  limit: number,
  cursorValue: unknown,
): Promise<{ bills: BillView[]; nextCursor: string | null }> {
  const conditions = ['b.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`b.status = $${values.length}`);
  }
  if (filters.contactId) {
    values.push(filters.contactId);
    conditions.push(`b.contact_id = $${values.length}::uuid`);
  }
  if (filters.projectId) {
    values.push(filters.projectId);
    conditions.push(`b.project_id = $${values.length}::uuid`);
  }
  if (filters.siteId) {
    values.push(filters.siteId);
    conditions.push(`b.site_id = $${values.length}::uuid`);
  }
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`b.bill_date >= $${values.length}::date`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`b.bill_date <= $${values.length}::date`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(b.number ILIKE $${values.length} OR b.supplier_bill_no ILIKE $${values.length} OR c.name ILIKE $${values.length})`,
    );
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(b.bill_date, b.id) < ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<BillView>(
    `SELECT ${billColumns}
       FROM bills b JOIN contacts c ON c.id = b.contact_id
       LEFT JOIN projects p ON p.id = b.project_id
       LEFT JOIN sites s ON s.id = b.site_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY b.bill_date DESC, b.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1) as { billDate: string; id: string } | undefined;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.billDate, id: last.id }) : null;
  return { bills: page, nextCursor };
}

export async function getBill(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<BillView> {
  requireUuid(id, 'id');
  const result = await query<BillView>(
    `SELECT ${billColumns} FROM bills b
       JOIN contacts c ON c.id = b.contact_id
       LEFT JOIN projects p ON p.id = b.project_id
       LEFT JOIN sites s ON s.id = b.site_id
      WHERE b.id = $1 AND b.company_id = $2`,
    [id, companyId],
    executor,
  );
  const bill = result.rows[0];
  if (!bill) {
    throw new AppError('NOT_FOUND', 'The bill was not found.', { layer: 'repository/SQL' });
  }
  const items = await query<BillItemView>(
    `SELECT ${itemColumns} FROM bill_items l
       LEFT JOIN accounts a ON a.id = l.expense_account_id
      WHERE l.bill_id = $1 ORDER BY l.line_no`,
    [id],
    executor,
  );
  return { ...bill, items: items.rows };
}

interface BillInput {
  contactId: string;
  supplierBillNo: string | null;
  projectId: string | null;
  siteId: string | null;
  billDate: string;
  dueDate: string;
  currency: string;
  exchangeRate: string;
  notes: string | null;
  items: NormalizedItem[];
  totals: { subtotal: string; taxTotal: string; total: string };
}

function parseBillBody(body: Record<string, unknown>): BillInput {
  const billDate = parseDate(body.billDate ?? body.bill_date, 'billDate', true);
  const dueDate = parseDate(body.dueDate ?? body.due_date, 'dueDate', true);
  if (dueDate < billDate) {
    throw new AppError('VALIDATION_ERROR', 'dueDate cannot be before billDate.', {
      layer: 'route/validation',
    });
  }
  const items = parseDocItems(body.items, { accountField: 'expense' });
  return {
    contactId: requireUuid(body.contactId ?? body.contact_id, 'contactId'),
    supplierBillNo: optionalText(
      body.supplierBillNo ?? body.supplier_bill_no,
      'supplierBillNo',
      200,
    ),
    projectId: optionalUuid(body.projectId ?? body.project_id, 'projectId'),
    siteId: optionalUuid(body.siteId ?? body.site_id, 'siteId'),
    billDate,
    dueDate,
    currency: parseCurrency(body.currency),
    exchangeRate: parseExchangeRate(body.exchangeRate ?? body.exchange_rate),
    notes: optionalText(body.notes, 'notes', 4000),
    items,
    totals: totalsOf(items),
  };
}

async function validateExpenseAccounts(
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
      throw new AppError('NOT_FOUND', 'An expense account on the items was not found.', {
        layer: 'repository/SQL',
      });
    }
    if (account.type !== 'expense' || !account.isActive) {
      throw new AppError('VALIDATION_ERROR', 'Expense accounts must be active expense accounts.', {
        layer: 'service',
      });
    }
  }
}

async function findDuplicateSupplierBillNo(
  executor: Queryable,
  companyId: string,
  contactId: string,
  supplierBillNo: string | null,
  excludeId?: string,
): Promise<string | null> {
  if (!supplierBillNo) return null;
  const result = await query<{ id: string }>(
    `SELECT id FROM bills
      WHERE company_id = $1 AND contact_id = $2 AND supplier_bill_no = $3
        AND status <> 'void' AND ($4::uuid IS NULL OR id <> $4::uuid)
      LIMIT 1`,
    [companyId, contactId, supplierBillNo, excludeId ?? null],
    executor,
  );
  return result.rows[0]?.id ?? null;
}

async function assertUniqueSupplierBillNo(
  executor: Queryable,
  companyId: string,
  input: Pick<BillInput, 'contactId' | 'supplierBillNo'>,
  excludeId?: string,
): Promise<void> {
  const duplicateId = await findDuplicateSupplierBillNo(
    executor,
    companyId,
    input.contactId,
    input.supplierBillNo,
    excludeId,
  );
  if (duplicateId) {
    throw new AppError('DUPLICATE_BILL', 'A bill with this supplier bill number already exists.', {
      details: { billId: duplicateId },
      layer: 'service',
    });
  }
}

async function insertBillRow(
  executor: Queryable,
  companyId: string,
  input: BillInput,
  userId: string,
): Promise<string> {
  await validateDocRefs(executor, companyId, input);
  await assertUniqueSupplierBillNo(executor, companyId, input);
  await validateExpenseAccounts(executor, companyId, input.items);
  const inserted = await query<{ id: string }>(
    `INSERT INTO bills
       (company_id, number, supplier_bill_no, contact_id, project_id, site_id,
        bill_date, due_date, status, currency, exchange_rate, subtotal,
        tax_total, total, notes, created_by)
     VALUES ($1, 'DRAFT-' || gen_random_uuid()::text, $2, $3, $4, $5,
             $6::date, $7::date, 'draft', $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      companyId,
      input.supplierBillNo,
      input.contactId,
      input.projectId,
      input.siteId,
      input.billDate,
      input.dueDate,
      input.currency,
      input.exchangeRate,
      input.totals.subtotal,
      input.totals.taxTotal,
      input.totals.total,
      input.notes,
      userId,
    ],
    executor,
  );
  const id = inserted.rows[0]?.id;
  if (!id) {
    throw new AppError('INTERNAL', 'The bill could not be created.', {
      layer: 'repository/SQL',
    });
  }
  await insertDocumentItems(executor, 'bill_items', 'bill_id', id, companyId, input.items);
  return id;
}

export async function createBill(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BillView> {
  const input = parseBillBody(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const id = await insertBillRow(client, companyId, input, metadata.actorUserId);
      return getBill(companyId, id, client);
    },
  );
}

export async function patchBill(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BillView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM bills WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The bill was not found.', { layer: 'repository/SQL' });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft bills can be edited.', {
          details: { status: row.status },
          layer: 'service',
        });
      }
      const current = await getBill(companyId, id, client);
      const merged = {
        ...current,
        ...changes,
        items: changes.items ?? current.items,
      } as Record<string, unknown>;
      const input = parseBillBody(merged);
      await assertUniqueSupplierBillNo(client, companyId, input, id);
      await query(
        `UPDATE bills SET supplier_bill_no=$3, contact_id=$4, project_id=$5, site_id=$6,
           bill_date=$7::date, due_date=$8::date, currency=$9, exchange_rate=$10,
           subtotal=$11, tax_total=$12, total=$13, notes=$14
         WHERE id=$1 AND company_id=$2`,
        [
          id,
          companyId,
          input.supplierBillNo,
          input.contactId,
          input.projectId,
          input.siteId,
          input.billDate,
          input.dueDate,
          input.currency,
          input.exchangeRate,
          input.totals.subtotal,
          input.totals.taxTotal,
          input.totals.total,
          input.notes,
        ],
        client,
      );
      await query(`DELETE FROM bill_items WHERE bill_id = $1`, [id], client);
      await insertDocumentItems(client, 'bill_items', 'bill_id', id, companyId, input.items);
      return getBill(companyId, id, client);
    },
  );
}

export async function postBill(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BillView> {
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
        billDate: string;
        total: string;
        taxTotal: string;
        exchangeRate: string;
      }>(
        `SELECT id, status, contact_id AS "contactId", project_id AS "projectId",
                site_id AS "siteId", bill_date::text AS "billDate",
                total::text AS total, tax_total::text AS "taxTotal",
                exchange_rate::text AS "exchangeRate"
           FROM bills WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const bill = locked.rows[0];
      if (!bill) {
        throw new AppError('NOT_FOUND', 'The bill was not found.', { layer: 'repository/SQL' });
      }
      if (bill.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft bills can be posted.', {
          details: { status: bill.status },
          layer: 'service',
        });
      }
      const settings = await getSettings(companyId);
      const threshold = new Decimal(settings.requireReceiptAbove);
      if (
        threshold.greaterThan(0) &&
        new Decimal(bill.total).greaterThan(threshold) &&
        !(await hasAttachment(client, 'bill', id))
      ) {
        throw new AppError(
          'RECEIPT_REQUIRED',
          'A receipt attachment is required before posting this bill.',
          { layer: 'service' },
        );
      }
      const rate = bill.exchangeRate;
      const items = await query<{
        lineSubtotal: string;
        expenseAccountId: string | null;
      }>(
        `SELECT line_subtotal::text AS "lineSubtotal", expense_account_id AS "expenseAccountId"
           FROM bill_items WHERE bill_id = $1 ORDER BY line_no`,
        [id],
        client,
      );
      const apAmount = ledgerAmount(bill.total, rate);
      const vatAmount = ledgerAmount(bill.taxTotal, rate);
      const debits: { amount: Decimal; line: Record<string, unknown> }[] = [];
      for (const item of items.rows) {
        const amount = ledgerAmount(item.lineSubtotal, rate);
        if (new Decimal(amount).greaterThan(0)) {
          debits.push({
            amount: new Decimal(amount),
            line: {
              account: item.expenseAccountId ?? undefined,
              systemKey: item.expenseAccountId ? undefined : 'MATERIALS',
              debit: amount,
              description: 'Bill expense',
            },
          });
        }
      }
      if (vatAmount !== '0.00' && new Decimal(vatAmount).greaterThan(0)) {
        debits.push({
          amount: new Decimal(vatAmount),
          line: {
            systemKey: 'VAT_INPUT',
            debit: vatAmount,
            description: 'VAT input',
          },
        });
      }
      const debitSum = debits.reduce((sum, d) => sum.plus(d.amount), new Decimal(0));
      const diff = new Decimal(apAmount).minus(debitSum);
      if (debits.length === 0 || !diff.isZero()) {
        if (debits.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'A zero-total bill cannot be posted.', {
            layer: 'service',
          });
        }
        // absorb rounding residuals on the largest debit line
        debits.sort((a, b) => b.amount.comparedTo(a.amount));
        const adjusted = round2(debits[0]!.amount.plus(diff));
        if (new Decimal(adjusted).lessThanOrEqualTo(0)) {
          throw new AppError('UNBALANCED', 'Posting rounding could not be balanced.', {
            layer: 'service',
          });
        }
        debits[0]!.line.debit = adjusted;
        debits[0]!.amount = new Decimal(adjusted);
      }
      const tag = {
        contactId: bill.contactId,
        projectId: bill.projectId,
        siteId: bill.siteId,
      };
      const posted = await postJournal(client, {
        companyId,
        date: bill.billDate,
        memo: `Bill ${id}`,
        sourceType: 'bill',
        sourceId: id,
        projectId: bill.projectId,
        siteId: bill.siteId,
        userId: metadata.actorUserId,
        lines: [
          ...debits.map((d) => ({ ...d.line, ...tag })),
          {
            systemKey: 'AP',
            credit: apAmount,
            ...tag,
            description: 'Accounts payable',
          },
        ],
      });
      const prefixes = await getDocPrefixes(client, companyId);
      const number = await nextDocNumber(client, companyId, 'bill', prefixes.bill, bill.billDate);
      await query(
        `UPDATE bills SET number = $3, status = 'posted', journal_entry_id = $4,
           updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, number, posted.entryId],
        client,
      );
      return getBill(companyId, id, client);
    },
  );
}

export async function voidBill(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BillView> {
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
           FROM bills WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const bill = locked.rows[0];
      if (!bill) {
        throw new AppError('NOT_FOUND', 'The bill was not found.', { layer: 'repository/SQL' });
      }
      if (!['posted', 'partially_paid', 'paid'].includes(bill.status)) {
        throw new AppError('CONFLICT', 'Only posted bills can be cancelled.', {
          details: { status: bill.status },
          layer: 'service',
        });
      }
      const payments = await query<{ id: string }>(
        `SELECT p.id FROM payments p
           JOIN payment_allocations pa ON pa.payment_id = p.id
          WHERE pa.bill_id = $1 AND p.company_id = $2 AND p.status = 'posted'
          LIMIT 1`,
        [id, companyId],
        client,
      );
      if (payments.rows[0]) {
        throw new AppError('CONFLICT', 'Cancel or unallocate the payments before cancelling this bill.', {
          details: { paymentId: payments.rows[0].id },
          layer: 'service',
        });
      }
      if (bill.journalEntryId) {
        await reverseJournal(client, bill.journalEntryId, {
          date: reversalDate,
          reason,
          userId: metadata.actorUserId,
        });
      }
      await query(
        `UPDATE bills SET status = 'void', void_reason = $3, voided_at = now(),
           updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, reason],
        client,
      );
      return getBill(companyId, id, client);
    },
  );
}

export async function deleteBill(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(id, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    (client) =>
      deleteDraftRecord(client, {
        table: 'bills',
        label: 'bill',
        attachmentType: 'bill',
        companyId,
        id,
      }),
  );
}

export interface PayablesSummary {
  totalPayable: string;
  overdue: string;
  dueIn7Days: string;
  bySupplier: {
    contactId: string;
    name: string;
    payable: string;
    overdue: string;
    billCount: number;
  }[];
}

export async function payablesSummary(companyId: string): Promise<PayablesSummary> {
  const totals = await query<{ total: string; overdue: string; dueSoon: string }>(
    `SELECT COALESCE(SUM(balance), 0)::numeric(18,2)::text AS total,
            COALESCE(SUM(balance) FILTER (WHERE days_overdue > 0), 0)::numeric(18,2)::text AS overdue,
            COALESCE(SUM(balance) FILTER (
              WHERE days_overdue = 0 AND due_date <= CURRENT_DATE + 7
            ), 0)::numeric(18,2)::text AS "dueSoon"
       FROM v_payables WHERE company_id = $1`,
    [companyId],
  );
  const bySupplier = await query<{
    contactId: string;
    name: string;
    payable: string;
    overdue: string;
    billCount: number;
  }>(
    `SELECT p.contact_id AS "contactId", c.name,
            SUM(p.balance)::numeric(18,2)::text AS payable,
            COALESCE(SUM(p.balance) FILTER (WHERE p.days_overdue > 0), 0)::numeric(18,2)::text AS overdue,
            COUNT(*)::int AS "billCount"
       FROM v_payables p JOIN contacts c ON c.id = p.contact_id
      WHERE p.company_id = $1
      GROUP BY p.contact_id, c.name
      ORDER BY payable DESC`,
    [companyId],
  );
  const row = totals.rows[0];
  return {
    totalPayable: row?.total ?? '0.00',
    overdue: row?.overdue ?? '0.00',
    dueIn7Days: row?.dueSoon ?? '0.00',
    bySupplier: bySupplier.rows,
  };
}
