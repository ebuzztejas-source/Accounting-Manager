import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { createCompanyCache } from '../../cache.js';
import type { RequestMetadata } from '../auth/auth.types.js';

export const accountsCache = createCompanyCache<unknown[]>({ ttl: 300_000 });

export interface AccountView {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: string;
  subtype: string | null;
  balance?: string;
  parentId: string | null;
  systemKey: string | null;
  isSystem: boolean;
  isActive: boolean;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const accountTypes = new Set(['asset', 'liability', 'equity', 'income', 'expense']);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const columns = `id, company_id AS "companyId", code, name, type, subtype,
  parent_id AS "parentId", system_key AS "systemKey", is_system AS "isSystem",
  is_active AS "isActive", description, created_at AS "createdAt",
  updated_at AS "updatedAt"`;

function requireUuid(id: string): void {
  if (!uuidPattern.test(id)) {
    throw new AppError('VALIDATION_ERROR', 'A valid account id is required.', {
      layer: 'route/validation',
    });
  }
}

function optionalText(value: unknown, field: string, max = 500): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a string.`, {
      layer: 'route/validation',
    });
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${field} is too long.`, { layer: 'route/validation' });
  }
  return trimmed || null;
}

export interface AccountFilters {
  type?: string;
  q?: string;
  active?: boolean;
}

function parseFilters(input: {
  type?: unknown;
  q?: unknown;
  active?: unknown;
}): { filters: AccountFilters; cacheKey: string } {
  const filters: AccountFilters = {};
  if (input.type !== undefined) {
    if (typeof input.type !== 'string' || !accountTypes.has(input.type)) {
      throw new AppError('VALIDATION_ERROR', 'type must be a valid account type.', {
        layer: 'route/validation',
      });
    }
    filters.type = input.type;
  }
  if (input.q !== undefined) {
    if (typeof input.q !== 'string' || input.q.length > 200) {
      throw new AppError('VALIDATION_ERROR', 'q must be a string up to 200 chars.', {
        layer: 'route/validation',
      });
    }
    const trimmed = input.q.trim();
    if (trimmed) filters.q = trimmed;
  }
  if (input.active !== undefined) {
    if (input.active !== 'true' && input.active !== 'false') {
      throw new AppError('VALIDATION_ERROR', 'active must be true or false.', {
        layer: 'route/validation',
      });
    }
    filters.active = input.active === 'true';
  }
  return { filters, cacheKey: JSON.stringify(filters) };
}

export async function listAccounts(
  companyId: string,
  filters: AccountFilters,
  cacheKey: string,
  executor?: Queryable,
): Promise<AccountView[]> {
  const cached = accountsCache.get(companyId, cacheKey) as AccountView[] | undefined;
  if (cached) return cached;
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.type) {
    values.push(filters.type);
    conditions.push(`type = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(`(code ILIKE $${values.length} OR name ILIKE $${values.length})`);
  }
  if (filters.active !== undefined) {
    values.push(filters.active);
    conditions.push(`is_active = $${values.length}`);
  }
  const result = await query<AccountView>(
    `SELECT ${columns},
            COALESCE((
              SELECT SUM(d.debit - d.credit)
                FROM ledger_daily d
               WHERE d.company_id = accounts.company_id AND d.account_id = accounts.id
            ), 0)::text AS balance
       FROM accounts
      WHERE ${conditions.join(' AND ')}
      ORDER BY code, id`,
    values,
    executor,
  );
  accountsCache.set(companyId, cacheKey, result.rows);
  return result.rows;
}

export function parseAccountQuery(queryInput: Record<string, unknown>) {
  return parseFilters({
    type: queryInput.type,
    q: queryInput.q,
    active: queryInput.active,
  });
}

export async function createAccount(
  companyId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AccountView> {
  const code = optionalText(input.code, 'code', 50);
  const name = optionalText(input.name, 'name', 200);
  const type = optionalText(input.type, 'type', 20);
  if (!code || !name || !type) {
    throw new AppError('VALIDATION_ERROR', 'code, name and type are required.', {
      layer: 'route/validation',
    });
  }
  if (!accountTypes.has(type)) {
    throw new AppError('VALIDATION_ERROR', 'type must be a valid account type.', {
      layer: 'route/validation',
    });
  }
  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const inserted = await query<AccountView>(
        `INSERT INTO accounts (company_id, code, name, type, subtype, parent_id,
                               system_key, is_system, is_active, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, false), COALESCE($9, true), $10)
         RETURNING ${columns}`,
        [
          companyId,
          code,
          name,
          type,
          optionalText(input.subtype, 'subtype', 100),
          typeof input.parentId === 'string' ? input.parentId : null,
          optionalText(input.systemKey, 'systemKey', 100),
          typeof input.isSystem === 'boolean' ? input.isSystem : null,
          typeof input.isActive === 'boolean' ? input.isActive : null,
          optionalText(input.description, 'description', 2000),
        ],
        client,
      );
      const account = inserted.rows[0];
      if (!account) {
        throw new AppError('INTERNAL', 'The account could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return account;
    },
  );
  accountsCache.bumpVersion(companyId);
  return result;
}

const patchable = new Set([
  'code',
  'name',
  'subtype',
  'parentId',
  'systemKey',
  'isActive',
  'description',
]);

export async function patchAccount(
  companyId: string,
  accountId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<AccountView> {
  requireUuid(accountId);
  if (changes.type !== undefined) {
    throw new AppError('VALIDATION_ERROR', 'The account type cannot be changed.', {
      layer: 'route/validation',
    });
  }
  const unknownKeys = Object.keys(changes).filter((key) => !patchable.has(key));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<AccountView>(
        `SELECT ${columns} FROM accounts WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [accountId, companyId],
        client,
      );
      const account = existing.rows[0];
      if (!account) {
        throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
      }
      if (
        account.isSystem &&
        changes.systemKey !== undefined &&
        changes.systemKey !== account.systemKey
      ) {
        throw new AppError('FORBIDDEN', 'The system key of a system account cannot be changed.', {
          layer: 'service',
        });
      }
      const assignments: string[] = [];
      const values: unknown[] = [accountId, companyId];
      const columnFor: Record<string, string> = {
        code: 'code',
        name: 'name',
        subtype: 'subtype',
        parentId: 'parent_id',
        systemKey: 'system_key',
        isActive: 'is_active',
        description: 'description',
      };
      for (const [key, column] of Object.entries(columnFor)) {
        if (changes[key] === undefined) continue;
        values.push(changes[key]);
        assignments.push(`${column} = $${values.length}`);
      }
      if (assignments.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'No supported account fields were provided.', {
          layer: 'route/validation',
        });
      }
      const updated = await query<AccountView>(
        `UPDATE accounts SET ${assignments.join(', ')}, updated_at = now()
          WHERE id = $1 AND company_id = $2 RETURNING ${columns}`,
        values,
        client,
      );
      const result = updated.rows[0];
      if (!result) {
        throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
      }
      return result;
    },
  ).then((account) => {
    accountsCache.bumpVersion(companyId);
    return account;
  });
}

export async function deleteAccount(
  companyId: string,
  accountId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(accountId);
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ isSystem: boolean }>(
        `SELECT is_system AS "isSystem" FROM accounts
          WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [accountId, companyId],
        client,
      );
      const account = existing.rows[0];
      if (!account) {
        throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
      }
      if (account.isSystem) {
        throw new AppError('FORBIDDEN', 'System accounts cannot be deleted.', {
          layer: 'service',
        });
      }
      const lines = await query<{ count: number }>(
        `SELECT count(*)::int AS count FROM journal_lines
          WHERE account_id = $1 AND company_id = $2`,
        [accountId, companyId],
        client,
      );
      if ((lines.rows[0]?.count ?? 0) > 0) {
        throw new AppError('CONFLICT', 'Accounts with ledger lines cannot be deleted; deactivate it instead.', {
          layer: 'service',
        });
      }
      await query(`DELETE FROM accounts WHERE id = $1 AND company_id = $2`, [accountId, companyId], client);
    },
  );
  accountsCache.bumpVersion(companyId);
}

export async function accountBalance(
  companyId: string,
  accountId: string,
  asOfInput: unknown,
): Promise<{ accountId: string; asOf: string; debit: string; credit: string; balance: string }> {
  requireUuid(accountId);
  const asOf =
    asOfInput === undefined || asOfInput === null || asOfInput === ''
      ? new Date().toISOString().slice(0, 10)
      : typeof asOfInput === 'string' && datePattern.test(asOfInput)
        ? asOfInput
        : null;
  if (!asOf) {
    throw new AppError('VALIDATION_ERROR', 'asOf must be an ISO date (YYYY-MM-DD).', {
      layer: 'route/validation',
    });
  }
  const account = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE id = $1 AND company_id = $2`,
    [accountId, companyId],
  );
  if (!account.rows[0]) {
    throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
  }
  const result = await query<{ debit: string; credit: string }>(
    `SELECT COALESCE(SUM(l.debit), 0)::text AS debit,
            COALESCE(SUM(l.credit), 0)::text AS credit
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.company_id = $1 AND l.account_id = $2
        AND e.status = 'posted' AND l.entry_date <= $3`,
    [companyId, accountId, asOf],
  );
  const row = result.rows[0];
  const debit = row?.debit ?? '0';
  const credit = row?.credit ?? '0';
  const balance = new Decimal(debit).minus(credit).toFixed(2);
  return { accountId, asOf, debit, credit, balance };
}

export interface AccountContactBalance {
  contactId: string;
  name: string;
  type: string;
  debit: string;
  credit: string;
}

/** Per-contact debit/credit totals on one account — powers creditor/debtor sub-rows (AP, AR). */
export async function accountContactBalances(
  companyId: string,
  accountId: string,
): Promise<AccountContactBalance[]> {
  requireUuid(accountId);
  const account = await query<{ id: string }>(
    `SELECT id FROM accounts WHERE id = $1 AND company_id = $2`,
    [accountId, companyId],
  );
  if (!account.rows[0]) {
    throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
  }
  const result = await query<AccountContactBalance>(
    `SELECT c.id AS "contactId", c.name, c.type,
            COALESCE(SUM(l.debit) FILTER (WHERE e.status = 'posted'), 0)::numeric(18,2)::text AS debit,
            COALESCE(SUM(l.credit) FILTER (WHERE e.status = 'posted'), 0)::numeric(18,2)::text AS credit
       FROM contacts c
       LEFT JOIN journal_lines l ON l.contact_id = c.id AND l.account_id = $2
       LEFT JOIN journal_entries e ON e.id = l.entry_id
      WHERE c.company_id = $1 AND c.is_active = true
      GROUP BY c.id, c.name, c.type
      ORDER BY c.name`,
    [companyId, accountId],
  );
  return result.rows;
}
