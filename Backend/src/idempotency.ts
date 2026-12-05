import { createHash } from 'node:crypto';
import { AppError } from './errors.js';
import { query, type Queryable } from './db.js';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function hashBody(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(body))).digest('hex');
}

export async function runIdempotent<T>(
  client: Queryable,
  companyId: string,
  key: string,
  body: unknown,
  execute: () => Promise<T>,
): Promise<T> {
  if (!key.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Idempotency-Key cannot be empty.', {
      layer: 'route/validation',
    });
  }

  const requestHash = hashBody(body);
  await query(
    `INSERT INTO idempotency_keys (company_id, key, request_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (company_id, key) DO NOTHING`,
    [companyId, key, requestHash],
    client,
  );
  const existing = await query<{ request_hash: string; response: T | null }>(
    `SELECT request_hash, response
       FROM idempotency_keys
      WHERE company_id = $1 AND key = $2
      FOR UPDATE`,
    [companyId, key],
    client,
  );
  const record = existing.rows[0];
  if (!record) {
    throw new AppError('INTERNAL', 'The idempotency record could not be loaded.', {
      layer: 'repository/SQL',
    });
  }
  if (record.request_hash !== requestHash) {
    throw new AppError('CONFLICT', 'This Idempotency-Key was already used with a different body.', {
      layer: 'service',
    });
  }
  if (record.response !== null) return record.response;

  const response = await execute();
  await query(
    `UPDATE idempotency_keys
        SET response = $3::jsonb
      WHERE company_id = $1 AND key = $2 AND request_hash = $4`,
    [companyId, key, JSON.stringify(response), requestHash],
    client,
  );
  return response;
}
