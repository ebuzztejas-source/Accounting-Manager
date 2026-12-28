import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import { postJournal } from '../../lib/posting.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  money,
  optionalUuid,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';
import { getEmployee } from '../employees/employees.service.js';

export interface AdvanceView {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName?: string | null;
  advanceDate: string;
  amount: string;
  recovered: string;
  outstanding: string;
  monthlyRecovery: string;
  status: string;
  paidFromAccountId: string | null;
  journalEntryId: string | null;
  createdAt: unknown;
}

const advanceColumns = `a.id, a.company_id AS "companyId", a.employee_id AS "employeeId",
  e.full_name AS "employeeName", a.advance_date::text AS "advanceDate",
  a.amount::text AS amount, a.recovered::text AS recovered,
  (a.amount - a.recovered)::text AS outstanding,
  a.monthly_recovery::text AS "monthlyRecovery", a.status,
  a.paid_from_account_id AS "paidFromAccountId",
  a.journal_entry_id AS "journalEntryId", a.created_at AS "createdAt"`;

const advanceJoins = `FROM salary_advances a JOIN employees e ON e.id = a.employee_id`;

export function parseAdvanceBody(body: Record<string, unknown>) {
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  const monthlyRecovery = money(body.monthlyRecovery ?? body.monthly_recovery, 'monthlyRecovery');
  if (!monthlyRecovery.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'monthlyRecovery must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  return {
    employeeId: requireUuid(body.employeeId ?? body.employee_id, 'employeeId'),
    advanceDate: parseDate(body.date ?? body.advanceDate ?? body.advance_date, 'date', true),
    amount,
    monthlyRecovery,
    paidFromAccountId: optionalUuid(
      body.paidFromAccountId ?? body.paid_from_account_id ?? body.accountId,
      'paidFromAccountId',
    ),
  };
}

async function validatePaidFrom(
  executor: Queryable,
  companyId: string,
  accountId: string | null,
): Promise<void> {
  if (!accountId) return;
  const account = await query<{ id: string; type: string; subtype: string | null; isActive: boolean }>(
    `SELECT id, type, subtype, is_active AS "isActive" FROM accounts
      WHERE id = $1 AND company_id = $2`,
    [accountId, companyId],
    executor,
  );
  const row = account.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The paid-from account was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (row.type !== 'asset' || !['cash', 'bank'].includes(row.subtype ?? '') || !row.isActive) {
    throw new AppError(
      'VALIDATION_ERROR',
      'paidFromAccountId must be an active cash or bank account.',
      { layer: 'service' },
    );
  }
}

export async function createAdvance(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AdvanceView> {
  const input = parseAdvanceBody(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const employee = await getEmployee(companyId, input.employeeId, client);
      await validatePaidFrom(client, companyId, input.paidFromAccountId);
      const inserted = await query<{ id: string }>(
        `INSERT INTO salary_advances
           (company_id, employee_id, advance_date, amount, monthly_recovery,
            paid_from_account_id, created_by)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7)
         RETURNING id`,
        [
          companyId,
          input.employeeId,
          input.advanceDate,
          round2(input.amount),
          round2(input.monthlyRecovery),
          input.paidFromAccountId,
          metadata.actorUserId,
        ],
        client,
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The advance could not be created.', {
          layer: 'repository/SQL',
        });
      }
      if (input.paidFromAccountId) {
        const posted = await postJournal(client, {
          companyId,
          date: input.advanceDate,
          memo: `Salary advance ${employee.employeeNo} - ${employee.fullName}`,
          sourceType: 'manual',
          sourceId: id,
          userId: metadata.actorUserId,
          lines: [
            {
              systemKey: 'STAFF_ADVANCES',
              debit: round2(input.amount),
              contactId: null,
              description: 'Salary advance',
            },
            {
              account: input.paidFromAccountId,
              credit: round2(input.amount),
              description: 'Advance paid',
            },
          ],
        });
        await query(
          `UPDATE salary_advances SET journal_entry_id = $3 WHERE id = $1 AND company_id = $2`,
          [id, companyId, posted.entryId],
          client,
        );
      }
      const view = await query<AdvanceView>(
        `SELECT ${advanceColumns} ${advanceJoins} WHERE a.id = $1 AND a.company_id = $2`,
        [id, companyId],
        client,
      );
      return view.rows[0]!;
    },
  );
}

export async function listAdvances(
  companyId: string,
  filters: { employeeId?: string; status?: string; year?: number },
  limit: number,
  cursorValue: unknown,
): Promise<{ advances: AdvanceView[]; nextCursor: string | null }> {
  const conditions = ['a.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.employeeId) {
    values.push(filters.employeeId);
    conditions.push(`a.employee_id = $${values.length}::uuid`);
  }
  if (filters.status) {
    if (!['open', 'recovered', 'cancelled'].includes(filters.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be open, recovered or cancelled.', {
        layer: 'route/validation',
      });
    }
    values.push(filters.status);
    conditions.push(`a.status = $${values.length}`);
  }
  if (filters.year) {
    values.push(filters.year);
    conditions.push(`EXTRACT(YEAR FROM a.advance_date) = $${values.length}`);
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(a.advance_date, a.id) > ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<AdvanceView>(
    `SELECT ${advanceColumns} ${advanceJoins}
      WHERE ${conditions.join(' AND ')}
      ORDER BY a.advance_date, a.id
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.advanceDate, id: last.id }) : null;
  return { advances: page, nextCursor };
}

export function parseAdvanceQuery(input: Record<string, unknown>) {
  const filters: { employeeId?: string; status?: string; year?: number } = {};
  const employeeId = optionalUuid(input.employeeId ?? input.employee_id, 'employeeId');
  if (employeeId) filters.employeeId = employeeId;
  if (input.status !== undefined && input.status !== '') {
    if (typeof input.status !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'status must be a string.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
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
  return { filters, limit: parseLimit(input.limit) };
}
