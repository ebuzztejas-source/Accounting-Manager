import { AppError } from '../../errors.js';
import { query, withTx } from '../../db.js';
import type { RequestMetadata } from '../auth/auth.types.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAYLOAD_BYTES = 512 * 1024;

export interface RegisterDayView {
  workDate: string;
  payload: Record<string, unknown>;
  updatedAt: string;
}

function parseDate(value: unknown, field: string): string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be an ISO date (YYYY-MM-DD).`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function parsePayload(body: Record<string, unknown>): Record<string, unknown> {
  const payload = body.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new AppError('VALIDATION_ERROR', 'payload must be a JSON object.', {
      layer: 'route/validation',
    });
  }
  const serialized = JSON.stringify(payload);
  if (serialized.length > MAX_PAYLOAD_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'payload is too large.', {
      layer: 'route/validation',
    });
  }
  return payload as Record<string, unknown>;
}

export async function listRegisterDays(
  companyId: string,
  fromInput: unknown,
  toInput: unknown,
): Promise<RegisterDayView[]> {
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (fromInput !== undefined && fromInput !== '') {
    values.push(parseDate(fromInput, 'from'));
    conditions.push(`work_date >= $${values.length}::date`);
  }
  if (toInput !== undefined && toInput !== '') {
    values.push(parseDate(toInput, 'to'));
    conditions.push(`work_date <= $${values.length}::date`);
  }
  const result = await query<RegisterDayView>(
    `SELECT work_date::text AS "workDate", payload,
            updated_at::text AS "updatedAt"
       FROM cash_register_days
      WHERE ${conditions.join(' AND ')}
      ORDER BY work_date DESC
      LIMIT 400`,
    values,
  );
  return result.rows;
}

export async function upsertRegisterDay(
  companyId: string,
  workDateInput: unknown,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RegisterDayView> {
  const workDate = parseDate(workDateInput, 'workDate');
  const payload = parsePayload(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const result = await query<RegisterDayView>(
        `INSERT INTO cash_register_days (company_id, work_date, payload, created_by)
         VALUES ($1, $2::date, $3::jsonb, $4)
         ON CONFLICT (company_id, work_date)
         DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
         RETURNING work_date::text AS "workDate", payload,
                   updated_at::text AS "updatedAt"`,
        [companyId, workDate, JSON.stringify(payload), metadata.actorUserId],
        client,
      );
      const day = result.rows[0];
      if (!day) {
        throw new AppError('INTERNAL', 'The register day could not be saved.', {
          layer: 'repository/SQL',
        });
      }
      return day;
    },
  );
}

export async function deleteRegisterDay(
  companyId: string,
  workDateInput: unknown,
): Promise<void> {
  const workDate = parseDate(workDateInput, 'workDate');
  const result = await query(
    `DELETE FROM cash_register_days WHERE company_id = $1 AND work_date = $2::date`,
    [companyId, workDate],
  );
  if (result.rowCount === 0) {
    throw new AppError('NOT_FOUND', 'The saved register day was not found.', {
      layer: 'repository/SQL',
    });
  }
}
