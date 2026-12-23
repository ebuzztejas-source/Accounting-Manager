import { AppError } from '../../errors.js';
import { env } from '../../config/env.js';
import { query, type Queryable } from '../../db.js';
import { logger } from '../../logger.js';
import { sendMail } from '../../lib/mailer.js';
import type { CompanyRole } from '../auth/auth.types.js';

export interface AppNotificationView {
  id: string;
  companyId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: unknown;
  createdAt: unknown;
}

const notificationColumns = `id, company_id AS "companyId", type, title, body, link,
  entity_type AS "entityType", entity_id AS "entityId",
  read_at AS "readAt", created_at AS "createdAt"`;

export async function listNotifications(
  userId: string,
  companyId: string,
  options: { unreadOnly?: boolean; limit?: number } = {},
): Promise<AppNotificationView[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const result = await query<AppNotificationView>(
    `SELECT ${notificationColumns} FROM notifications
      WHERE user_id = $1 AND company_id = $2
        ${options.unreadOnly ? 'AND read_at IS NULL' : ''}
      ORDER BY created_at DESC
      LIMIT $3`,
    [userId, companyId, limit],
  );
  return result.rows;
}

export async function unreadCount(userId: string, companyId: string): Promise<number> {
  const result = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM notifications
      WHERE user_id = $1 AND company_id = $2 AND read_at IS NULL`,
    [userId, companyId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function markRead(
  userId: string,
  companyId: string,
  id: string,
): Promise<boolean> {
  const result = await query(
    `UPDATE notifications SET read_at = now()
      WHERE id = $1 AND user_id = $2 AND company_id = $3 AND read_at IS NULL`,
    [id, userId, companyId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function markAllRead(userId: string, companyId: string): Promise<number> {
  const result = await query(
    `UPDATE notifications SET read_at = now()
      WHERE user_id = $1 AND company_id = $2 AND read_at IS NULL`,
    [userId, companyId],
  );
  return result.rowCount ?? 0;
}

/** Active user ids in a company holding any of the given roles. */
export async function memberIdsByRole(
  companyId: string,
  roles: readonly CompanyRole[],
  executor?: Queryable,
): Promise<string[]> {
  const result = await query<{ userId: string }>(
    `SELECT cu.user_id AS "userId"
       FROM company_users cu
       JOIN users u ON u.id = cu.user_id
      WHERE cu.company_id = $1 AND cu.is_active AND u.is_active
        AND cu.role = ANY($2::text[])`,
    [companyId, [...roles]],
    executor,
  );
  return result.rows.map((row) => row.userId);
}

export interface NotifyInput {
  companyId: string;
  userIds: string[];
  type: string;
  title: string;
  body?: string;
  /** Frontend path, e.g. /cash-vouchers/<id>. */
  link?: string;
  entityType?: string;
  entityId?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Creates in-app notifications and sends a best-effort email per recipient.
 * Never throws: notification failures must not break the triggering request.
 */
export async function notifyUsers(input: NotifyInput): Promise<void> {
  const userIds = [...new Set(input.userIds.filter(Boolean))];
  if (userIds.length === 0) return;
  try {
    await query(
      `INSERT INTO notifications
         (company_id, user_id, type, title, body, link, entity_type, entity_id)
       SELECT $1, recipient, $3, $4, $5, $6, $7, $8
         FROM unnest($2::uuid[]) AS recipient`,
      [
        input.companyId,
        userIds,
        input.type,
        input.title,
        input.body ?? null,
        input.link ?? null,
        input.entityType ?? null,
        input.entityId ?? null,
      ],
    );
  } catch (error) {
    logger.warn({ err: error, type: input.type }, 'failed to store notifications');
    return;
  }

  const recipients = await query<{ id: string; email: string }>(
    `SELECT id, email FROM users WHERE id = ANY($1::uuid[]) AND is_active`,
    [userIds],
  ).catch((error: unknown) => {
    logger.warn({ err: error }, 'failed to load notification recipients');
    return { rows: [] as { id: string; email: string }[] };
  });
  const absoluteLink = input.link ? `${env.appBaseUrl.replace(/\/$/, '')}${input.link}` : null;
  for (const recipient of recipients.rows) {
    const text = [input.body, absoluteLink].filter(Boolean).join('\n\n');
    const html = [
      `<p>${escapeHtml(input.body ?? input.title)}</p>`,
      absoluteLink
        ? `<p><a href="${escapeHtml(absoluteLink)}">Open in Accounting Manager</a></p>`
        : '',
    ]
      .filter(Boolean)
      .join('');
    // Fire-and-forget: SMTP latency must not delay the triggering request.
    // sendMail never rejects (it logs and returns false on failure).
    void sendMail({ to: recipient.email, subject: input.title, text, html });
  }
}

async function actorName(userId: string | null | undefined): Promise<string> {
  if (!userId) return 'A team member';
  const result = await query<{ name: string }>(
    `SELECT COALESCE(full_name, email) AS name FROM users WHERE id = $1`,
    [userId],
  ).catch(() => ({ rows: [] as { name: string }[] }));
  return result.rows[0]?.name ?? 'A team member';
}

interface VoucherNotifyInfo {
  id: string;
  voucherNo: string;
  payeeName: string;
  purpose: string;
  amount: string;
  projectName?: string | null;
  createdBy?: string | null;
}

export async function notifyVoucherSubmitted(
  companyId: string,
  voucher: VoucherNotifyInfo,
  actorUserId: string,
): Promise<void> {
  try {
    const [approvers, requester] = await Promise.all([
      memberIdsByRole(companyId, ['owner', 'accountant']),
      actorName(actorUserId),
    ]);
    const recipients = approvers.filter((id) => id !== actorUserId);
    if (recipients.length === 0) return;
    await notifyUsers({
      companyId,
      userIds: recipients,
      type: 'voucher_submitted',
      title: `Approval needed: cash voucher ${voucher.voucherNo}`,
      body:
        `${voucher.payeeName} — TZS ${voucher.amount}` +
        (voucher.projectName ? ` — ${voucher.projectName}` : '') +
        `. Purpose: ${voucher.purpose}. Requested by ${requester}.`,
      link: `/cash-vouchers/${voucher.id}`,
      entityType: 'cash_voucher',
      entityId: voucher.id,
    });
  } catch (error) {
    logger.warn({ err: error }, 'voucher submitted notification failed');
  }
}

export async function notifyVoucherOutcome(
  companyId: string,
  voucher: VoucherNotifyInfo,
  outcome: 'approved' | 'paid' | 'void',
  actorUserId: string,
): Promise<void> {
  try {
    if (!voucher.createdBy || voucher.createdBy === actorUserId) return;
    const actor = await actorName(actorUserId);
    const verb =
      outcome === 'approved' ? 'approved' : outcome === 'paid' ? 'paid' : 'cancelled';
    await notifyUsers({
      companyId,
      userIds: [voucher.createdBy],
      type: `voucher_${outcome}`,
      title: `Cash voucher ${voucher.voucherNo} ${verb}`,
      body: `Your cash voucher for ${voucher.payeeName} (TZS ${voucher.amount}) was ${verb} by ${actor}.`,
      link: `/cash-vouchers/${voucher.id}`,
      entityType: 'cash_voucher',
      entityId: voucher.id,
    });
  } catch (error) {
    logger.warn({ err: error }, 'voucher outcome notification failed');
  }
}

interface PayrollNotifyInfo {
  id: string;
  number: string;
  periodYear: number;
  periodMonth: number;
  netTotal: string;
  createdBy?: string | null;
}

function periodLabel(run: PayrollNotifyInfo): string {
  return `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}`;
}

export async function notifyPayrollRunSubmitted(
  companyId: string,
  run: PayrollNotifyInfo,
  actorUserId: string,
): Promise<void> {
  try {
    const [approvers, requester] = await Promise.all([
      memberIdsByRole(companyId, ['owner']),
      actorName(actorUserId),
    ]);
    const recipients = approvers.filter((id) => id !== actorUserId);
    if (recipients.length === 0) return;
    await notifyUsers({
      companyId,
      userIds: recipients,
      type: 'payroll_submitted',
      title: `Approval needed: payroll run ${run.number}`,
      body: `Payroll for ${periodLabel(run)} (net TZS ${run.netTotal}) is ready for approval. Created by ${requester}.`,
      link: `/payroll/runs/${run.id}`,
      entityType: 'payroll_run',
      entityId: run.id,
    });
  } catch (error) {
    logger.warn({ err: error }, 'payroll submitted notification failed');
  }
}

export async function notifyPayrollRunOutcome(
  companyId: string,
  run: PayrollNotifyInfo,
  outcome: 'approved' | 'paid' | 'void',
  actorUserId: string,
): Promise<void> {
  try {
    if (!run.createdBy || run.createdBy === actorUserId) return;
    const actor = await actorName(actorUserId);
    const verb =
      outcome === 'approved' ? 'approved' : outcome === 'paid' ? 'paid' : 'cancelled';
    await notifyUsers({
      companyId,
      userIds: [run.createdBy],
      type: `payroll_${outcome}`,
      title: `Payroll run ${run.number} ${verb}`,
      body: `Payroll for ${periodLabel(run)} was ${verb} by ${actor}.`,
      link: `/payroll/runs/${run.id}`,
      entityType: 'payroll_run',
      entityId: run.id,
    });
  } catch (error) {
    logger.warn({ err: error }, 'payroll outcome notification failed');
  }
}

const REMINDER_INTERVAL_HOURS = 24;

/**
 * Reminds approvers about vouchers / payroll runs stuck in draft.
 * Returns the number of reminder notifications created.
 */
export async function sendApprovalReminders(): Promise<number> {
  const staleHours = env.approvalReminderHours;
  let sent = 0;

  const vouchers = await query<{
    id: string;
    companyId: string;
    voucherNo: string;
    payeeName: string;
    purpose: string;
    amount: string;
    projectName: string | null;
    createdBy: string | null;
    createdAt: string;
  }>(
    `SELECT v.id, v.company_id AS "companyId", v.voucher_no AS "voucherNo",
            v.payee_name AS "payeeName", v.purpose, v.amount::text AS amount,
            p.name AS "projectName", v.created_by AS "createdBy",
            v.created_at AS "createdAt"
       FROM cash_vouchers v
       LEFT JOIN projects p ON p.id = v.project_id
      WHERE v.status = 'draft'
        AND v.created_at < now() - make_interval(hours => $1::int)`,
    [staleHours],
  );

  for (const voucher of vouchers.rows) {
    const approvers = (await memberIdsByRole(voucher.companyId, ['owner', 'accountant'])).filter(
      (id) => id !== voucher.createdBy,
    );
    for (const userId of approvers) {
      const recent = await query(
        `SELECT 1 FROM notifications
          WHERE user_id = $1 AND type = 'approval_reminder'
            AND entity_type = 'cash_voucher' AND entity_id = $2
            AND created_at > now() - make_interval(hours => $3::int)
          LIMIT 1`,
        [userId, voucher.id, REMINDER_INTERVAL_HOURS],
      );
      if (recent.rows.length > 0) continue;
      await notifyUsers({
        companyId: voucher.companyId,
        userIds: [userId],
        type: 'approval_reminder',
        title: `Reminder: cash voucher ${voucher.voucherNo} awaiting approval`,
        body:
          `${voucher.payeeName} — TZS ${voucher.amount}` +
          (voucher.projectName ? ` — ${voucher.projectName}` : '') +
          `. Waiting since ${new Date(voucher.createdAt).toLocaleDateString()}.`,
        link: `/cash-vouchers/${voucher.id}`,
        entityType: 'cash_voucher',
        entityId: voucher.id,
      });
      sent += 1;
    }
  }

  const runs = await query<{
    id: string;
    companyId: string;
    number: string;
    periodYear: number;
    periodMonth: number;
    netTotal: string;
    createdBy: string | null;
    createdAt: string;
  }>(
    `SELECT id, company_id AS "companyId", number,
            period_year AS "periodYear", period_month AS "periodMonth",
            net_total::text AS "netTotal", created_by AS "createdBy",
            created_at AS "createdAt"
       FROM payroll_runs
      WHERE status = 'draft'
        AND created_at < now() - make_interval(hours => $1::int)`,
    [staleHours],
  );

  for (const run of runs.rows) {
    const approvers = (await memberIdsByRole(run.companyId, ['owner'])).filter(
      (id) => id !== run.createdBy,
    );
    for (const userId of approvers) {
      const recent = await query(
        `SELECT 1 FROM notifications
          WHERE user_id = $1 AND type = 'approval_reminder'
            AND entity_type = 'payroll_run' AND entity_id = $2
            AND created_at > now() - make_interval(hours => $3::int)
          LIMIT 1`,
        [userId, run.id, REMINDER_INTERVAL_HOURS],
      );
      if (recent.rows.length > 0) continue;
      await notifyUsers({
        companyId: run.companyId,
        userIds: [userId],
        type: 'approval_reminder',
        title: `Reminder: payroll run ${run.number} awaiting approval`,
        body: `Payroll for ${periodLabel(run)} (net TZS ${run.netTotal}) is still waiting for approval.`,
        link: `/payroll/runs/${run.id}`,
        entityType: 'payroll_run',
        entityId: run.id,
      });
      sent += 1;
    }
  }

  return sent;
}

export function parseNotificationQuery(input: Record<string, unknown>) {
  const unreadOnly =
    input.unread === 'true' || input.unread === '1' || input.unreadOnly === 'true';
  const rawLimit = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
    throw new AppError('VALIDATION_ERROR', 'limit must be an integer from 1 to 200.', {
      layer: 'route/validation',
    });
  }
  return { unreadOnly, limit: rawLimit };
}
