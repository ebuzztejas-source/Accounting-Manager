import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor } from '../../pagination.js';
import { getSettings } from '../companies/companies.service.js';
import { hasAttachment } from '../attachments/attachments.service.js';
import {
  notifyVoucherOutcome,
  notifyVoucherSubmitted,
} from '../notifications/notifications.service.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  createPostedExpenseInTx,
  parseExpenseBody,
  type ExpenseInput,
} from '../expenses/expenses.service.js';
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

export interface VoucherView {
  id: string;
  companyId: string;
  voucherNo: string;
  voucherDate: string;
  payeeName: string;
  purpose: string;
  amount: string;
  projectId: string | null;
  projectName?: string | null;
  siteId: string | null;
  siteName?: string | null;
  status: string;
  approvedBy?: string | null;
  approvedAt?: unknown;
  expenseId: string | null;
  createdBy: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

const voucherColumns = `v.id, v.company_id AS "companyId", v.voucher_no AS "voucherNo",
  v.voucher_date::text AS "voucherDate", v.payee_name AS "payeeName", v.purpose,
  v.amount::text AS amount, v.project_id AS "projectId", p.name AS "projectName",
  v.site_id AS "siteId", s.name AS "siteName", v.status,
  COALESCE(u.full_name, u.email, v.approved_by::text) AS "approvedBy",
  v.approved_at AS "approvedAt",
  v.expense_id AS "expenseId", v.created_by AS "createdBy",
  v.created_at AS "createdAt", v.updated_at AS "updatedAt"`;

const voucherJoins = `FROM cash_vouchers v
   LEFT JOIN projects p ON p.id = v.project_id
   LEFT JOIN sites s ON s.id = v.site_id
   LEFT JOIN users u ON u.id = v.approved_by`;

const voucherStatuses = new Set(['draft', 'approved', 'paid', 'void']);

export function parseVoucherQuery(input: Record<string, unknown>) {
  const filters: {
    status?: string;
    from?: string;
    to?: string;
    projectId?: string;
    siteId?: string;
    q?: string;
  } = {};
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !voucherStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid voucher status.', {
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

export async function listVouchers(
  companyId: string,
  filters: ReturnType<typeof parseVoucherQuery>['filters'],
  limit: number,
  cursorValue: unknown,
): Promise<{ vouchers: VoucherView[]; nextCursor: string | null }> {
  const conditions = ['v.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`v.status = $${values.length}`);
  }
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`v.voucher_date >= $${values.length}::date`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`v.voucher_date <= $${values.length}::date`);
  }
  if (filters.projectId) {
    values.push(filters.projectId);
    conditions.push(`v.project_id = $${values.length}::uuid`);
  }
  if (filters.siteId) {
    values.push(filters.siteId);
    conditions.push(`v.site_id = $${values.length}::uuid`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(v.voucher_no ILIKE $${values.length} OR v.payee_name ILIKE $${values.length} OR v.purpose ILIKE $${values.length})`,
    );
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(v.voucher_date, v.id) < ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<VoucherView>(
    `SELECT ${voucherColumns} ${voucherJoins}
      WHERE ${conditions.join(' AND ')}
      ORDER BY v.voucher_date DESC, v.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1) as { voucherDate: string; id: string } | undefined;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.voucherDate, id: last.id }) : null;
  return { vouchers: page, nextCursor };
}

export async function getVoucher(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<VoucherView> {
  requireUuid(id, 'id');
  const result = await query<VoucherView>(
    `SELECT ${voucherColumns} ${voucherJoins}
      WHERE v.id = $1 AND v.company_id = $2`,
    [id, companyId],
    executor,
  );
  const voucher = result.rows[0];
  if (!voucher) {
    throw new AppError('NOT_FOUND', 'The cash voucher was not found.', { layer: 'repository/SQL' });
  }
  return voucher;
}

interface VoucherInput {
  voucherDate: string;
  payeeName: string;
  purpose: string;
  amount: Decimal;
  projectId: string | null;
  siteId: string | null;
}

function parseVoucherBody(body: Record<string, unknown>): VoucherInput {
  const payeeName = optionalText(body.payeeName ?? body.payee_name ?? body.payee, 'payeeName', 300);
  if (!payeeName) {
    throw new AppError('VALIDATION_ERROR', 'payeeName is required.', { layer: 'route/validation' });
  }
  const purpose = optionalText(body.purpose, 'purpose', 2000);
  if (!purpose) {
    throw new AppError('VALIDATION_ERROR', 'purpose is required.', { layer: 'route/validation' });
  }
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  return {
    voucherDate: parseDate(body.date ?? body.voucherDate ?? body.voucher_date, 'date', true),
    payeeName,
    purpose,
    amount,
    projectId: optionalUuid(body.projectId ?? body.project_id, 'projectId'),
    siteId: optionalUuid(body.siteId ?? body.site_id, 'siteId'),
  };
}

export async function createVoucher(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  const input = parseVoucherBody(body);
  const voucher = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const voucherNo = await nextDocNumber(
        client,
        companyId,
        'cash_voucher',
        'CV',
        input.voucherDate,
      );
      const inserted = await query<{ id: string }>(
        `INSERT INTO cash_vouchers
           (company_id, voucher_no, voucher_date, payee_name, purpose, amount,
            project_id, site_id, status, created_by)
         VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,'draft',$9)
         RETURNING id`,
        [
          companyId,
          voucherNo,
          input.voucherDate,
          input.payeeName,
          input.purpose,
          round2(input.amount),
          input.projectId,
          input.siteId,
          metadata.actorUserId,
        ],
        client,
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The cash voucher could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return getVoucher(companyId, id, client);
    },
  );
  await notifyVoucherSubmitted(companyId, voucher, metadata.actorUserId);
  return voucher;
}

export async function patchVoucher(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM cash_vouchers WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The cash voucher was not found.', {
          layer: 'repository/SQL',
        });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft vouchers can be edited.', {
          details: { status: row.status },
          layer: 'service',
        });
      }
      const current = await getVoucher(companyId, id, client);
      const merged = {
        voucherDate: changes.date ?? changes.voucherDate ?? changes.voucher_date ?? current.voucherDate,
        payeeName: changes.payeeName ?? changes.payee_name ?? changes.payee ?? current.payeeName,
        purpose: changes.purpose ?? current.purpose,
        amount: changes.amount ?? current.amount,
        projectId:
          changes.projectId !== undefined
            ? changes.projectId
            : changes.project_id !== undefined
              ? changes.project_id
              : current.projectId,
        siteId:
          changes.siteId !== undefined
            ? changes.siteId
            : changes.site_id !== undefined
              ? changes.site_id
              : current.siteId,
      } as Record<string, unknown>;
      const input = parseVoucherBody(merged);
      await query(
        `UPDATE cash_vouchers SET voucher_date=$3::date, payee_name=$4, purpose=$5,
           amount=$6, project_id=$7, site_id=$8
         WHERE id=$1 AND company_id=$2`,
        [
          id,
          companyId,
          input.voucherDate,
          input.payeeName,
          input.purpose,
          round2(input.amount),
          input.projectId,
          input.siteId,
        ],
        client,
      );
      return getVoucher(companyId, id, client);
    },
  );
}

async function transitionVoucher(
  companyId: string,
  id: string,
  fromStatuses: string[],
  toStatus: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  requireUuid(id, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const params: unknown[] = [id, companyId, toStatus, fromStatuses];
      const result = await query<{ id: string }>(
        `UPDATE cash_vouchers SET status = $3, updated_at = now()
          WHERE id = $1 AND company_id = $2 AND status = ANY($4::text[])
          RETURNING id`,
        params,
        client,
      );
      if (!result.rows[0]) {
        const exists = await query<{ status: string }>(
          `SELECT status FROM cash_vouchers WHERE id = $1 AND company_id = $2`,
          [id, companyId],
          client,
        );
        if (!exists.rows[0]) {
          throw new AppError('NOT_FOUND', 'The cash voucher was not found.', {
            layer: 'repository/SQL',
          });
        }
        throw new AppError('CONFLICT', `A ${exists.rows[0].status} voucher cannot be changed.`, {
          details: { status: exists.rows[0].status },
          layer: 'service',
        });
      }
      return getVoucher(companyId, id, client);
    },
  );
}

export async function approveVoucher(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  requireUuid(id, 'id');
  const voucher = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const result = await query<{ id: string }>(
        `UPDATE cash_vouchers SET status = 'approved', approved_by = $3,
           approved_at = now(), updated_at = now()
          WHERE id = $1 AND company_id = $2 AND status = 'draft'
          RETURNING id`,
        [id, companyId, metadata.actorUserId],
        client,
      );
      if (!result.rows[0]) {
        const exists = await query<{ status: string }>(
          `SELECT status FROM cash_vouchers WHERE id = $1 AND company_id = $2`,
          [id, companyId],
          client,
        );
        if (!exists.rows[0]) {
          throw new AppError('NOT_FOUND', 'The cash voucher was not found.', {
            layer: 'repository/SQL',
          });
        }
        throw new AppError('CONFLICT', `A ${exists.rows[0].status} voucher cannot be approved.`, {
          details: { status: exists.rows[0].status },
          layer: 'service',
        });
      }
      return getVoucher(companyId, id, client);
    },
  );
  await notifyVoucherOutcome(companyId, voucher, 'approved', metadata.actorUserId);
  return voucher;
}

export async function payVoucher(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  requireUuid(id, 'id');
  const paid = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const locked = await query<{
        id: string;
        status: string;
        voucherNo: string;
        voucherDate: string;
        payeeName: string;
        amount: string;
        projectId: string | null;
        siteId: string | null;
        expenseId: string | null;
      }>(
        `SELECT id, status, voucher_no AS "voucherNo",
                voucher_date::text AS "voucherDate", payee_name AS "payeeName",
                amount::text AS amount, project_id AS "projectId", site_id AS "siteId",
                expense_id AS "expenseId"
           FROM cash_vouchers WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const voucher = locked.rows[0];
      if (!voucher) {
        throw new AppError('NOT_FOUND', 'The cash voucher was not found.', { layer: 'repository/SQL' });
      }
      if (voucher.status !== 'approved') {
        throw new AppError('CONFLICT', 'Only approved vouchers can be paid.', {
          details: { status: voucher.status },
          layer: 'service',
        });
      }
      if (voucher.expenseId) {
        throw new AppError('CONFLICT', 'This voucher has already been paid.', {
          layer: 'service',
        });
      }
      const settings = await getSettings(companyId);
      const threshold = new Decimal(settings.requireReceiptAbove);
      if (
        threshold.greaterThan(0) &&
        new Decimal(voucher.amount).greaterThan(threshold) &&
        !(await hasAttachment(client, 'cash_voucher', id))
      ) {
        throw new AppError(
          'RECEIPT_REQUIRED',
          'A receipt attachment is required before paying this voucher.',
          { layer: 'service' },
        );
      }
      const expenseDate =
        body.expenseDate === undefined || body.expenseDate === null || body.expenseDate === ''
          ? voucher.voucherDate
          : parseDate(body.expenseDate, 'expenseDate', true);
      const expenseInput: ExpenseInput = parseExpenseBody({
        date: expenseDate,
        payeeName: voucher.payeeName,
        payeeContactId: body.payeeContactId ?? body.payee_contact_id,
        amount: voucher.amount,
        taxAmount: '0',
        method: body.method ?? 'cash',
        reference: body.reference ?? `CV ${voucher.voucherNo}`,
        description: body.description,
        expenseAccountId: body.expenseAccountId ?? body.expense_account_id,
        paidFromAccountId: body.paidFromAccountId ?? body.paid_from_account_id,
        projectId: voucher.projectId,
        siteId: voucher.siteId,
      });
      const expense = await createPostedExpenseInTx(
        client,
        companyId,
        expenseInput,
        metadata.actorUserId,
      );
      await query(
        `UPDATE cash_vouchers SET status = 'paid', expense_id = $3, updated_at = now()
         WHERE id = $1 AND company_id = $2`,
        [id, companyId, expense.id],
        client,
      );
      return getVoucher(companyId, id, client);
    },
  );
  await notifyVoucherOutcome(companyId, paid, 'paid', metadata.actorUserId);
  return paid;
}

export async function voidVoucher(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<VoucherView> {
  requireUuid(id, 'id');
  const voucher = await transitionVoucher(
    companyId,
    id,
    ['draft', 'approved'],
    'void',
    metadata,
  );
  await notifyVoucherOutcome(companyId, voucher, 'void', metadata.actorUserId);
  return voucher;
}

export async function deleteVoucher(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(id, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    (client) =>
      deleteDraftRecord(client, {
        table: 'cash_vouchers',
        label: 'cash voucher',
        attachmentType: 'cash_voucher',
        companyId,
        id,
      }),
  );
}
