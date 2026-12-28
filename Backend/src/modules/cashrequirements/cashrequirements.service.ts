import { AppError } from '../../errors.js';
import { query, type Queryable } from '../../db.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import { requireUuid } from '../sales/common.js';
import { createVoucher, approveVoucher } from '../vouchers/vouchers.service.js';
import { logger } from '../../logger.js';

export interface CashRequirementView {
  id: string;
  companyId: string;
  requirementNo: string;
  amount: string;
  purpose: string;
  projectId: string | null;
  projectName: string | null;
  siteId: string | null;
  siteName: string | null;
  requesterName: string | null;
  requesterPhone: string | null;
  status: string;
  source: string;
  rawMessage: string | null;
  rejectionReason: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: unknown;
  voucherId: string | null;
  voucherNo: string | null;
  expenseId: string | null;
  createdAt: unknown;
}

const columns = `r.id, r.company_id AS "companyId", r.requirement_no AS "requirementNo",
  r.amount::text AS amount, r.purpose,
  r.project_id AS "projectId", p.name AS "projectName",
  r.site_id AS "siteId", s.name AS "siteName",
  r.requester_name AS "requesterName", r.requester_phone AS "requesterPhone",
  r.status, r.source, r.raw_message AS "rawMessage",
  r.rejection_reason AS "rejectionReason",
  r.approved_by AS "approvedBy", au.full_name AS "approvedByName",
  r.approved_at AS "approvedAt",
  r.voucher_id AS "voucherId", v.voucher_no AS "voucherNo",
  r.expense_id AS "expenseId", r.created_at AS "createdAt"`;

const from = `FROM cash_requirements r
  LEFT JOIN projects p ON p.id = r.project_id
  LEFT JOIN sites s ON s.id = r.site_id
  LEFT JOIN users au ON au.id = r.approved_by
  LEFT JOIN cash_vouchers v ON v.id = r.voucher_id`;

export async function listRequirements(
  companyId: string,
  options: {
    status?: string | undefined;
    q?: string | undefined;
    limit?: number;
    year?: number | undefined;
  } = {},
): Promise<CashRequirementView[]> {
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const result = await query<CashRequirementView>(
    `SELECT ${columns} ${from}
      WHERE r.company_id = $1
        AND ($2::text IS NULL OR r.status = $2)
        AND ($3::int IS NULL OR EXTRACT(YEAR FROM r.created_at) = $3)
        AND ($4::text IS NULL OR r.requirement_no ILIKE '%' || $4 || '%'
             OR r.purpose ILIKE '%' || $4 || '%'
             OR r.requester_name ILIKE '%' || $4 || '%'
             OR r.requester_phone ILIKE '%' || $4 || '%')
      ORDER BY r.created_at DESC
      LIMIT $5`,
    [companyId, options.status ?? null, options.year ?? null, options.q ?? null, limit],
  );
  return result.rows;
}

export async function getRequirement(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<CashRequirementView> {
  requireUuid(id, 'id');
  const result = await query<CashRequirementView>(
    `SELECT ${columns} ${from} WHERE r.id = $1 AND r.company_id = $2`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The cash requirement was not found.', {
      layer: 'repository/SQL',
    });
  }
  return row;
}

export async function setRequirementStatus(
  companyId: string,
  id: string,
  status: 'approved' | 'rejected',
  metadata: RequestMetadata & { actorUserId: string },
  reason?: string,
): Promise<CashRequirementView> {
  requireUuid(id, 'id');
  const existing = await getRequirement(companyId, id);
  if (existing.status !== 'pending') {
    throw new AppError('CONFLICT', `A ${existing.status} requirement cannot be ${status}.`, {
      details: { status: existing.status },
      layer: 'service',
    });
  }
  await query(
    `UPDATE cash_requirements
        SET status = $3,
            approved_by = CASE WHEN $3 = 'approved' THEN $4 ELSE approved_by END,
            approved_at = CASE WHEN $3 = 'approved' THEN now() ELSE approved_at END,
            rejection_reason = $5,
            updated_at = now()
      WHERE id = $1 AND company_id = $2 AND status = 'pending'`,
    [id, companyId, status, metadata.actorUserId, reason ?? null],
  );
  return getRequirement(companyId, id);
}

/**
 * Converts an approved requirement into an approved cash voucher —
 * approval of the requirement already authorized the spend, so the voucher
 * is created and approved in one step, ready to be paid.
 */
export async function convertRequirement(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ requirement: CashRequirementView; voucherId: string; voucherNo: string }> {
  requireUuid(id, 'id');
  const existing = await getRequirement(companyId, id);
  if (existing.status !== 'approved') {
    throw new AppError('CONFLICT', `Only approved requirements can be converted (status: ${existing.status}).`, {
      details: { status: existing.status },
      layer: 'service',
    });
  }
  const voucher = await createVoucher(
    companyId,
    {
      date: new Date().toISOString().slice(0, 10),
      payeeName: existing.requesterName ?? 'Staff cash request',
      purpose: existing.purpose,
      amount: existing.amount,
      projectId: existing.projectId,
      siteId: existing.siteId,
    },
    metadata,
  );
  const approved = await approveVoucher(companyId, voucher.id, metadata);
  await query(
    `UPDATE cash_requirements
        SET status = 'converted', voucher_id = $3, updated_at = now()
      WHERE id = $1 AND company_id = $2 AND status = 'approved'`,
    [id, companyId, voucher.id],
  );
  logger.info({ requirementId: id, voucherId: voucher.id }, 'cash requirement converted to voucher');
  return {
    requirement: await getRequirement(companyId, id),
    voucherId: voucher.id,
    voucherNo: approved.voucherNo,
  };
}
