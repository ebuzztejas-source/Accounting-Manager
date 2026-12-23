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
  money,
  nextDocNumber,
  optionalText,
  optionalUuid,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';

export interface ExpenseView {
  id: string;
  companyId: string;
  number: string;
  expenseDate: string;
  payeeContactId: string | null;
  payeeContactName?: string | null;
  payeeName: string | null;
  expenseAccountId: string;
  expenseAccountCode?: string | null;
  expenseAccountName?: string | null;
  paidFromAccountId: string;
  paidFromAccountCode?: string | null;
  paidFromAccountName?: string | null;
  projectId: string | null;
  projectName?: string | null;
  siteId: string | null;
  siteName?: string | null;
  amount: string;
  taxAmount: string;
  vatTreatment: string;
  total: string;
  method: string;
  reference: string | null;
  description: string | null;
  status: string;
  journalEntryId: string | null;
  voidReason: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

const expenseColumns = `e.id, e.company_id AS "companyId", e.number,
  e.expense_date::text AS "expenseDate", e.payee_contact_id AS "payeeContactId",
  pc.name AS "payeeContactName", e.payee_name AS "payeeName",
  e.expense_account_id AS "expenseAccountId",
  ea.code AS "expenseAccountCode", ea.name AS "expenseAccountName",
  e.paid_from_account_id AS "paidFromAccountId",
  pa.code AS "paidFromAccountCode", pa.name AS "paidFromAccountName",
  e.project_id AS "projectId", p.name AS "projectName",
  e.site_id AS "siteId", s.name AS "siteName",
  e.amount::text AS amount, e.tax_amount::text AS "taxAmount",
  e.vat_treatment AS "vatTreatment", e.total::text AS total,
  e.method, e.reference, e.description, e.status,
  e.journal_entry_id AS "journalEntryId", e.void_reason AS "voidReason",
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;

const expenseJoins = `FROM expenses e
   LEFT JOIN contacts pc ON pc.id = e.payee_contact_id
   JOIN accounts ea ON ea.id = e.expense_account_id
   JOIN accounts pa ON pa.id = e.paid_from_account_id
   LEFT JOIN projects p ON p.id = e.project_id
   LEFT JOIN sites s ON s.id = e.site_id`;

const methods = new Set(['cash', 'bank', 'mobile_money', 'cheque']);
const expenseStatuses = new Set(['draft', 'posted', 'void']);
export const vatTreatments = new Set(['standard', 'exempt', 'non_creditable']);
export type VatTreatment = 'standard' | 'exempt' | 'non_creditable';

export function parseExpenseQuery(input: Record<string, unknown>) {
  const filters: {
    status?: string;
    from?: string;
    to?: string;
    projectId?: string;
    siteId?: string;
    vatTreatment?: string;
    q?: string;
  } = {};
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !expenseStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be draft, posted or void.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
  }
  if (input.from !== undefined && input.from !== null && input.from !== '') {
    filters.from = parseDate(input.from, 'from', true);
  }
  if (input.to !== undefined && input.to !== null && input.to !== '') {
    filters.to = parseDate(input.to, 'to', true);
  }
  const projectId = optionalUuid(input.projectId, 'projectId');
  const siteId = optionalUuid(input.siteId, 'siteId');
  if (projectId) filters.projectId = projectId;
  if (siteId) filters.siteId = siteId;
  if (input.vatTreatment !== undefined && input.vatTreatment !== null && input.vatTreatment !== '') {
    if (typeof input.vatTreatment !== 'string' || !vatTreatments.has(input.vatTreatment)) {
      throw new AppError('VALIDATION_ERROR', 'vatTreatment must be standard, exempt or non_creditable.', {
        layer: 'route/validation',
      });
    }
    filters.vatTreatment = input.vatTreatment;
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
  const limit = input.limit === undefined ? 100 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 500.', {
      layer: 'route/validation',
    });
  }
  return { filters, limit };
}

export async function listExpenses(
  companyId: string,
  filters: ReturnType<typeof parseExpenseQuery>['filters'],
  limit: number,
  cursorValue: unknown,
): Promise<{ expenses: ExpenseView[]; nextCursor: string | null }> {
  const conditions = ['e.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`e.status = $${values.length}`);
  }
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`e.expense_date >= $${values.length}::date`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`e.expense_date <= $${values.length}::date`);
  }
  if (filters.projectId) {
    values.push(filters.projectId);
    conditions.push(`e.project_id = $${values.length}::uuid`);
  }
  if (filters.siteId) {
    values.push(filters.siteId);
    conditions.push(`e.site_id = $${values.length}::uuid`);
  }
  if (filters.vatTreatment) {
    values.push(filters.vatTreatment);
    conditions.push(`e.vat_treatment = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(e.number ILIKE $${values.length} OR e.payee_name ILIKE $${values.length} OR e.reference ILIKE $${values.length})`,
    );
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(e.expense_date, e.id) < ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<ExpenseView>(
    `SELECT ${expenseColumns} ${expenseJoins}
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.expense_date DESC, e.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1) as { expenseDate: string; id: string } | undefined;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.expenseDate, id: last.id }) : null;
  return { expenses: page, nextCursor };
}

export async function getExpense(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<ExpenseView> {
  requireUuid(id, 'id');
  const result = await query<ExpenseView>(
    `SELECT ${expenseColumns} ${expenseJoins}
      WHERE e.id = $1 AND e.company_id = $2`,
    [id, companyId],
    executor,
  );
  const expense = result.rows[0];
  if (!expense) {
    throw new AppError('NOT_FOUND', 'The expense was not found.', { layer: 'repository/SQL' });
  }
  return expense;
}

export interface ExpenseInput {
  expenseDate: string;
  payeeContactId: string | null;
  payeeName: string | null;
  expenseAccountId: string;
  paidFromAccountId: string;
  projectId: string | null;
  siteId: string | null;
  amount: Decimal;
  taxAmount: Decimal;
  vatTreatment: VatTreatment;
  method: string;
  reference: string | null;
  description: string | null;
  total: string;
}

export function parseExpenseBody(body: Record<string, unknown>): ExpenseInput {
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  const taxAmount =
    body.taxAmount === undefined || body.taxAmount === null || body.taxAmount === ''
      ? new Decimal(0)
      : money(body.taxAmount, 'taxAmount');
  if (taxAmount.isNegative()) {
    throw new AppError('VALIDATION_ERROR', 'taxAmount cannot be negative.', {
      layer: 'route/validation',
    });
  }
  const vatRaw = body.vatTreatment ?? body.vat_treatment;
  const vatTreatment = vatRaw === undefined || vatRaw === null || vatRaw === '' ? 'standard' : vatRaw;
  if (typeof vatTreatment !== 'string' || !vatTreatments.has(vatTreatment)) {
    throw new AppError('VALIDATION_ERROR', 'vatTreatment must be standard, exempt or non_creditable.', {
      layer: 'route/validation',
    });
  }
  if (vatTreatment === 'exempt' && taxAmount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'An exempt expense cannot carry VAT.', {
      layer: 'route/validation',
    });
  }
  const method = typeof body.method === 'string' ? body.method : 'cash';
  if (!methods.has(method)) {
    throw new AppError('VALIDATION_ERROR', 'method must be cash, bank, mobile_money or cheque.', {
      layer: 'route/validation',
    });
  }
  const payeeContactId = optionalUuid(
    body.payeeContactId ?? body.payee_contact_id ?? body.contactId,
    'payeeContactId',
  );
  const payeeName = optionalText(body.payeeName ?? body.payee_name ?? body.payee, 'payee', 300);
  if (!payeeContactId && !payeeName) {
    throw new AppError('VALIDATION_ERROR', 'A payee contact or payee name is required.', {
      layer: 'route/validation',
    });
  }
  const total = round2(amount.plus(taxAmount));
  return {
    expenseDate: parseDate(body.date ?? body.expenseDate ?? body.expense_date, 'date', true),
    payeeContactId,
    payeeName,
    expenseAccountId: requireUuid(
      body.expenseAccountId ?? body.expense_account_id,
      'expenseAccountId',
    ),
    paidFromAccountId: requireUuid(
      body.paidFromAccountId ?? body.paid_from_account_id,
      'paidFromAccountId',
    ),
    projectId: optionalUuid(body.projectId ?? body.project_id, 'projectId'),
    siteId: optionalUuid(body.siteId ?? body.site_id, 'siteId'),
    amount,
    taxAmount,
    vatTreatment: vatTreatment as VatTreatment,
    method,
    reference: optionalText(body.reference, 'reference', 200),
    description: optionalText(body.description, 'description', 2000),
    total,
  };
}

async function validateExpenseRefs(
  executor: Queryable,
  companyId: string,
  input: ExpenseInput,
): Promise<void> {
  if (input.payeeContactId) {
    const contact = await query<{ id: string }>(
      `SELECT id FROM contacts WHERE id = $1 AND company_id = $2`,
      [input.payeeContactId, companyId],
      executor,
    );
    if (!contact.rows[0]) {
      throw new AppError('NOT_FOUND', 'The payee contact was not found.', {
        layer: 'repository/SQL',
      });
    }
  }
  const expenseAccount = await query<{ id: string; type: string; isActive: boolean }>(
    `SELECT id, type, is_active AS "isActive" FROM accounts
      WHERE id = $1 AND company_id = $2`,
    [input.expenseAccountId, companyId],
    executor,
  );
  const ea = expenseAccount.rows[0];
  if (!ea) {
    throw new AppError('NOT_FOUND', 'The expense account was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (ea.type !== 'expense' || !ea.isActive) {
    throw new AppError('VALIDATION_ERROR', 'expenseAccountId must be an active expense account.', {
      layer: 'service',
    });
  }
  const paidFrom = await query<{
    id: string;
    type: string;
    subtype: string | null;
    isActive: boolean;
  }>(
    `SELECT id, type, subtype, is_active AS "isActive" FROM accounts
      WHERE id = $1 AND company_id = $2`,
    [input.paidFromAccountId, companyId],
    executor,
  );
  const pa = paidFrom.rows[0];
  if (!pa) {
    throw new AppError('NOT_FOUND', 'The paid-from account was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (pa.type !== 'asset' || !['cash', 'bank'].includes(pa.subtype ?? '') || !pa.isActive) {
    throw new AppError(
      'VALIDATION_ERROR',
      'paidFromAccountId must be an active cash or bank account.',
      { layer: 'service' },
    );
  }
}

async function assertReceiptIfRequired(
  executor: Queryable,
  companyId: string,
  entityType: string,
  entityId: string,
  total: string,
): Promise<void> {
  const settings = await getSettings(companyId);
  const threshold = new Decimal(settings.requireReceiptAbove);
  if (
    threshold.greaterThan(0) &&
    new Decimal(total).greaterThan(threshold) &&
    !(await hasAttachment(executor, entityType, entityId))
  ) {
    throw new AppError(
      'RECEIPT_REQUIRED',
      'A receipt attachment is required before posting.',
      { layer: 'service' },
    );
  }
}

async function insertExpenseRow(
  executor: Queryable,
  companyId: string,
  input: ExpenseInput,
  userId: string,
): Promise<string> {
  await validateExpenseRefs(executor, companyId, input);
  const inserted = await query<{ id: string }>(
    `INSERT INTO expenses
       (company_id, number, expense_date, payee_contact_id, payee_name,
        expense_account_id, paid_from_account_id, project_id, site_id,
        amount, tax_amount, vat_treatment, total, method, reference, description,
        status, created_by)
     VALUES ($1, 'DRAFT-' || gen_random_uuid()::text, $2::date, $3, $4,
             $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'draft', $16)
     RETURNING id`,
    [
      companyId,
      input.expenseDate,
      input.payeeContactId,
      input.payeeName,
      input.expenseAccountId,
      input.paidFromAccountId,
      input.projectId,
      input.siteId,
      round2(input.amount),
      round2(input.taxAmount),
      input.vatTreatment,
      input.total,
      input.method,
      input.reference,
      input.description,
      userId,
    ],
    executor,
  );
  const id = inserted.rows[0]?.id;
  if (!id) {
    throw new AppError('INTERNAL', 'The expense could not be created.', {
      layer: 'repository/SQL',
    });
  }
  return id;
}

async function postExpenseInTx(
  executor: Queryable,
  companyId: string,
  id: string,
  userId: string,
): Promise<void> {
  const locked = await query<{
    id: string;
    status: string;
    expenseDate: string;
    amount: string;
    taxAmount: string;
    total: string;
    expenseAccountId: string;
    vatTreatment: string;
    paidFromAccountId: string;
    payeeContactId: string | null;
    projectId: string | null;
    siteId: string | null;
  }>(
    `SELECT id, status, expense_date::text AS "expenseDate",
            amount::text AS amount, tax_amount::text AS "taxAmount",
            vat_treatment AS "vatTreatment", total::text AS total,
            expense_account_id AS "expenseAccountId",
            paid_from_account_id AS "paidFromAccountId",
            payee_contact_id AS "payeeContactId",
            project_id AS "projectId", site_id AS "siteId"
       FROM expenses WHERE id = $1 AND company_id = $2 FOR UPDATE`,
    [id, companyId],
    executor,
  );
  const expense = locked.rows[0];
  if (!expense) {
    throw new AppError('NOT_FOUND', 'The expense was not found.', { layer: 'repository/SQL' });
  }
  if (expense.status !== 'draft') {
    throw new AppError('CONFLICT', 'Only draft expenses can be posted.', {
      details: { status: expense.status },
      layer: 'service',
    });
  }
  await assertReceiptIfRequired(executor, companyId, 'expense', id, expense.total);
  // Non-creditable VAT is not recoverable, so it is absorbed into the expense cost
  // instead of being posted to the input-VAT account.
  const expenseDebit =
    expense.vatTreatment === 'non_creditable' ? expense.total : expense.amount;
  const lines: Record<string, unknown>[] = [
    {
      account: expense.expenseAccountId,
      debit: expenseDebit,
      contactId: expense.payeeContactId,
      projectId: expense.projectId,
      siteId: expense.siteId,
      description:
        expense.vatTreatment === 'non_creditable' ? 'Expense (incl. non-creditable VAT)' : 'Expense',
    },
  ];
  if (expense.vatTreatment !== 'non_creditable' && new Decimal(expense.taxAmount).greaterThan(0)) {
    lines.push({
      systemKey: 'VAT_INPUT',
      debit: expense.taxAmount,
      contactId: expense.payeeContactId,
      projectId: expense.projectId,
      siteId: expense.siteId,
      description: 'Input VAT',
    });
  }
  lines.push({
    account: expense.paidFromAccountId,
    credit: expense.total,
    contactId: expense.payeeContactId,
    projectId: expense.projectId,
    siteId: expense.siteId,
    description: 'Expense payment',
  });
  const posted = await postJournal(executor, {
    companyId,
    date: expense.expenseDate,
    memo: `Expense ${id}`,
    sourceType: 'expense',
    sourceId: id,
    projectId: expense.projectId,
    siteId: expense.siteId,
    userId,
    lines,
  });
  const number = await nextDocNumber(executor, companyId, 'expense', 'EXP', expense.expenseDate);
  await query(
    `UPDATE expenses SET number = $3, status = 'posted', journal_entry_id = $4,
       updated_at = now()
     WHERE id = $1 AND company_id = $2`,
    [id, companyId, number, posted.entryId],
    executor,
  );
}

export async function createExpense(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ExpenseView> {
  const input = parseExpenseBody(body);
  const requestedStatus = body.status === undefined ? 'draft' : body.status;
  if (requestedStatus !== 'draft' && requestedStatus !== 'posted') {
    throw new AppError('VALIDATION_ERROR', 'status must be draft or posted.', {
      layer: 'route/validation',
    });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const id = await insertExpenseRow(client, companyId, input, metadata.actorUserId);
      if (requestedStatus === 'posted') {
        await postExpenseInTx(client, companyId, id, metadata.actorUserId);
      }
      return getExpense(companyId, id, client);
    },
  );
}

/** Creates and posts an expense inside the caller's transaction (used by cash vouchers). */
export async function createPostedExpenseInTx(
  executor: Queryable,
  companyId: string,
  input: ExpenseInput,
  userId: string,
): Promise<{ id: string }> {
  const id = await insertExpenseRow(executor, companyId, input, userId);
  await postExpenseInTx(executor, companyId, id, userId);
  return { id };
}

export async function patchExpense(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ExpenseView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM expenses WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The expense was not found.', { layer: 'repository/SQL' });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft expenses can be edited.', {
          details: { status: row.status },
          layer: 'service',
        });
      }
      const current = await getExpense(companyId, id, client);
      const merged = {
        ...current,
        ...changes,
        payeeContactId: changes.payeeContactId ?? changes.payee_contact_id ?? current.payeeContactId,
        payeeName: changes.payeeName ?? changes.payee_name ?? changes.payee ?? current.payeeName,
        expenseAccountId:
          changes.expenseAccountId ?? changes.expense_account_id ?? current.expenseAccountId,
        paidFromAccountId:
          changes.paidFromAccountId ?? changes.paid_from_account_id ?? current.paidFromAccountId,
        expenseDate: changes.date ?? changes.expenseDate ?? changes.expense_date ?? current.expenseDate,
      } as Record<string, unknown>;
      const input = parseExpenseBody(merged);
      await query(
        `UPDATE expenses SET expense_date=$3::date, payee_contact_id=$4, payee_name=$5,
           expense_account_id=$6, paid_from_account_id=$7, project_id=$8, site_id=$9,
           amount=$10, tax_amount=$11, vat_treatment=$16, total=$12, method=$13,
           reference=$14, description=$15
         WHERE id=$1 AND company_id=$2`,
        [
          id,
          companyId,
          input.expenseDate,
          input.payeeContactId,
          input.payeeName,
          input.expenseAccountId,
          input.paidFromAccountId,
          input.projectId,
          input.siteId,
          round2(input.amount),
          round2(input.taxAmount),
          input.total,
          input.method,
          input.reference,
          input.description,
          input.vatTreatment,
        ],
        client,
      );
      return getExpense(companyId, id, client);
    },
  );
}

export async function postExpense(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ExpenseView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await postExpenseInTx(client, companyId, id, metadata.actorUserId);
      return getExpense(companyId, id, client);
    },
  );
}

export async function voidExpense(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ExpenseView> {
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
           FROM expenses WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const expense = locked.rows[0];
      if (!expense) {
        throw new AppError('NOT_FOUND', 'The expense was not found.', { layer: 'repository/SQL' });
      }
      if (!['draft', 'posted'].includes(expense.status)) {
        throw new AppError('CONFLICT', 'Only draft or posted expenses can be cancelled.', {
          details: { status: expense.status },
          layer: 'service',
        });
      }
      if (expense.journalEntryId) {
        await reverseJournal(client, expense.journalEntryId, {
          date: reversalDate,
          reason,
          userId: metadata.actorUserId,
        });
      }
      await query(
        `UPDATE expenses SET status = 'void', void_reason = $3, updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, reason],
        client,
      );
      return getExpense(companyId, id, client);
    },
  );
}

export async function deleteExpense(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(id, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    (client) =>
      deleteDraftRecord(client, {
        table: 'expenses',
        label: 'expense',
        attachmentType: 'expense',
        companyId,
        id,
      }),
  );
}
