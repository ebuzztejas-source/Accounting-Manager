import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor, encodeNameCursor, decodeNameCursor, parseLimit } from '../../pagination.js';
import { postJournal, reverseJournal } from '../../lib/posting.js';
import { accountsCache } from '../accounts/accounts.service.js';

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
import { accountLedger, parseLedgerFilters } from '../ledger/ledger.service.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  money,
  nextDocNumber,
  optionalText,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';
import {
  detectMapping,
  mappingToJson,
  parseCsv,
  parseStatementRows,
  requireCsvFile,
  resolveMapping,
  type ColumnMapping,
  type ParsedStatementRow,
  type StatementRowError,
} from './csv.js';

export interface BankAccountView {
  id: string;
  companyId: string;
  accountId: string;
  bankName: string;
  accountName: string;
  accountNumber: string | null;
  currency: string;
  isActive: boolean;
  accountCode?: string | null;
  accountNameLedger?: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

const bankColumns = `ba.id, ba.company_id AS "companyId", ba.account_id AS "accountId",
  ba.bank_name AS "bankName", ba.account_name AS "accountName",
  ba.account_number AS "accountNumber", ba.currency, ba.is_active AS "isActive",
  a.code AS "accountCode", a.name AS "accountNameLedger",
  ba.created_at AS "createdAt", ba.updated_at AS "updatedAt"`;

const bankJoins = `FROM bank_accounts ba JOIN accounts a ON a.id = ba.account_id`;

/**
 * A transfer leg may reference either a bank_accounts row (preferred — carries
 * bank name/number) or a bare asset ledger account with subtype bank/cash
 * (e.g. "Cash on Hand"). Both resolve to the underlying ledger account id,
 * which is what bank_transfers.from_account_id / to_account_id store.
 */
async function resolveTransferLeg(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<{ accountId: string; isActive: boolean; label: string }> {
  requireUuid(id, 'id');
  const bank = await query<{ accountId: string; isActive: boolean; bankName: string; accountName: string }>(
    `SELECT account_id AS "accountId", is_active AS "isActive",
            bank_name AS "bankName", account_name AS "accountName"
       FROM bank_accounts WHERE id = $1 AND company_id = $2`,
    [id, companyId],
    executor,
  );
  const bankRow = bank.rows[0];
  if (bankRow) {
    return {
      accountId: bankRow.accountId,
      isActive: bankRow.isActive,
      label: `${bankRow.bankName} — ${bankRow.accountName}`,
    };
  }
  const account = await query<{ id: string; name: string; isActive: boolean }>(
    `SELECT id, name, is_active AS "isActive"
       FROM accounts
      WHERE id = $1 AND company_id = $2 AND type = 'asset'
        AND subtype IN ('bank', 'cash')`,
    [id, companyId],
    executor,
  );
  const accountRow = account.rows[0];
  if (!accountRow) {
    throw new AppError('NOT_FOUND', 'The bank or cash account was not found.', {
      layer: 'repository/SQL',
    });
  }
  return { accountId: accountRow.id, isActive: accountRow.isActive, label: accountRow.name };
}

async function getBankAccountRow(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<{ id: string; accountId: string; isActive: boolean }> {
  requireUuid(id, 'id');
  const result = await query<{ id: string; accountId: string; isActive: boolean }>(
    `SELECT id, account_id AS "accountId", is_active AS "isActive"
       FROM bank_accounts WHERE id = $1 AND company_id = $2`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The bank account was not found.', {
      layer: 'repository/SQL',
    });
  }
  return row;
}

export async function listBankAccounts(
  companyId: string,
  isActive: unknown,
  cursorValue: unknown,
): Promise<{ bankAccounts: BankAccountView[]; nextCursor: string | null }> {
  const conditions = ['ba.company_id = $1'];
  const values: unknown[] = [companyId];
  if (isActive !== undefined && isActive !== '') {
    if (isActive !== 'true' && isActive !== 'false') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be true or false.', {
        layer: 'route/validation',
      });
    }
    values.push(isActive === 'true');
    conditions.push(`ba.is_active = $${values.length}`);
  }
  const limit = parseLimit(undefined);
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeNameCursor(cursorValue);
    values.push(cursor.name, cursor.id);
    conditions.push(
      `(ba.bank_name, ba.id) > ($${values.length - 1}, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<BankAccountView>(
    `SELECT ${bankColumns} ${bankJoins}
      WHERE ${conditions.join(' AND ')}
      ORDER BY ba.bank_name, ba.id
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodeNameCursor({ name: last.bankName, id: last.id })
      : null;
  return { bankAccounts: page, nextCursor };
}

export async function getBankAccount(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<BankAccountView> {
  const result = await query<BankAccountView>(
    `SELECT ${bankColumns} ${bankJoins} WHERE ba.id = $1 AND ba.company_id = $2`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The bank account was not found.', {
      layer: 'repository/SQL',
    });
  }
  return row;
}

function parseBankAccountBody(body: Record<string, unknown>, partial: boolean) {
  const out: {
    bankName?: string;
    accountName?: string;
    accountNumber?: string | null;
    currency?: string;
    isActive?: boolean;
    accountId?: string;
  } = {};
  const bankName = optionalText(body.bankName ?? body.bank_name, 'bankName', 200);
  const accountName = optionalText(body.accountName ?? body.account_name, 'accountName', 200);
  if (!partial) {
    if (!bankName) {
      throw new AppError('VALIDATION_ERROR', 'bankName is required.', {
        layer: 'route/validation',
      });
    }
    if (!accountName) {
      throw new AppError('VALIDATION_ERROR', 'accountName is required.', {
        layer: 'route/validation',
      });
    }
    out.bankName = bankName;
    out.accountName = accountName;
  } else {
    if (body.bankName !== undefined || body.bank_name !== undefined) {
      if (!bankName) {
        throw new AppError('VALIDATION_ERROR', 'bankName cannot be empty.', {
          layer: 'route/validation',
        });
      }
      out.bankName = bankName;
    }
    if (body.accountName !== undefined || body.account_name !== undefined) {
      if (!accountName) {
        throw new AppError('VALIDATION_ERROR', 'accountName cannot be empty.', {
          layer: 'route/validation',
        });
      }
      out.accountName = accountName;
    }
  }
  if (body.accountNumber !== undefined || body.account_number !== undefined) {
    out.accountNumber =
      optionalText(body.accountNumber ?? body.account_number, 'accountNumber', 100) ?? null;
  }
  if (body.currency !== undefined) {
    const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new AppError('VALIDATION_ERROR', 'currency must be a 3-letter code.', {
        layer: 'route/validation',
      });
    }
    out.currency = currency;
  }
  if (body.isActive !== undefined || body.is_active !== undefined) {
    const value = body.isActive ?? body.is_active;
    if (typeof value !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be a boolean.', {
        layer: 'route/validation',
      });
    }
    out.isActive = value;
  }
  if (!partial && (body.accountId !== undefined || body.account_id !== undefined)) {
    out.accountId = requireUuid(body.accountId ?? body.account_id, 'accountId');
  }
  return out;
}

async function nextAccountCode(executor: Queryable, companyId: string): Promise<string> {
  const result = await query<{ code: string }>(
    `SELECT (COALESCE(MAX(CAST(code AS int)), 1000) + 1)::text AS code
       FROM accounts
      WHERE company_id = $1 AND code ~ '^[0-9]+$'`,
    [companyId],
    executor,
  );
  return result.rows[0]?.code ?? '1001';
}

export async function createBankAccount(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BankAccountView> {
  const input = parseBankAccountBody(body, false);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      let accountId = input.accountId ?? null;
      if (accountId) {
        const account = await query<{ id: string; type: string; isActive: boolean }>(
          `SELECT id, type, is_active AS "isActive" FROM accounts
            WHERE id = $1 AND company_id = $2`,
          [accountId, companyId],
          client,
        );
        const row = account.rows[0];
        if (!row) {
          throw new AppError('NOT_FOUND', 'The ledger account was not found.', {
            layer: 'repository/SQL',
          });
        }
        if (row.type !== 'asset' || !row.isActive) {
          throw new AppError(
            'VALIDATION_ERROR',
            'accountId must be an active asset account.',
            { layer: 'service' },
          );
        }
        const linked = await query<{ id: string }>(
          `SELECT id FROM bank_accounts WHERE account_id = $1 AND company_id = $2`,
          [accountId, companyId],
          client,
        );
        if (linked.rows[0]) {
          throw new AppError('CONFLICT', 'This ledger account is already linked to a bank account.', {
            layer: 'service',
          });
        }
      } else {
        const code = await nextAccountCode(client, companyId);
        const name =
          optionalText(body.name, 'name', 200) ??
          `${input.bankName} ${input.accountName}`.slice(0, 200);
        const inserted = await query<{ id: string }>(
          `INSERT INTO accounts (company_id, code, name, type, subtype, is_system)
           VALUES ($1, $2, $3, 'asset', 'bank', false)
           RETURNING id`,
          [companyId, code, name],
          client,
        );
        accountId = inserted.rows[0]?.id ?? null;
        if (!accountId) {
          throw new AppError('INTERNAL', 'The ledger account could not be created.', {
            layer: 'repository/SQL',
          });
        }
        accountsCache.bumpVersion(companyId);
      }
      const bank = await query<{ id: string }>(
        `INSERT INTO bank_accounts
           (company_id, account_id, bank_name, account_name, account_number, currency)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          companyId,
          accountId,
          input.bankName,
          input.accountName,
          input.accountNumber ?? null,
          input.currency ?? 'TZS',
        ],
        client,
      );
      const id = bank.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The bank account could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return getBankAccount(companyId, id, client);
    },
  );
}

export async function patchBankAccount(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<BankAccountView> {
  requireUuid(id, 'id');
  const input = parseBankAccountBody(changes, true);
  const sets: string[] = [];
  const values: unknown[] = [id, companyId];
  const push = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (input.bankName !== undefined) push('bank_name', input.bankName);
  if (input.accountName !== undefined) push('account_name', input.accountName);
  if (input.accountNumber !== undefined) push('account_number', input.accountNumber);
  if (input.currency !== undefined) push('currency', input.currency);
  if (input.isActive !== undefined) push('is_active', input.isActive);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await getBankAccountRow(companyId, id, client);
      if (sets.length > 0) {
        await query(
          `UPDATE bank_accounts SET ${sets.join(', ')}, updated_at = now()
            WHERE id = $1 AND company_id = $2`,
          values,
          client,
        );
      }
      return getBankAccount(companyId, id, client);
    },
  );
}

export async function bankRegister(
  companyId: string,
  id: string,
  filtersInput: Record<string, unknown>,
  cursorValue: unknown,
) {
  const bank = await getBankAccount(companyId, id);
  const { filters, limit } = parseLedgerFilters(filtersInput);
  const result = await accountLedger(companyId, bank.accountId, filters, limit, cursorValue);
  return {
    bankAccount: await getBankAccount(companyId, id),
    openingBalance: result.openingBalance,
    lines: result.lines,
    nextCursor: result.nextCursor,
  };
}

export interface TransferInput {
  fromBankAccountId: string;
  toBankAccountId: string;
  amount: Decimal;
  fee: Decimal;
  date: string;
  reference: string | null;
}

export function parseTransferBody(body: Record<string, unknown>): TransferInput {
  const from =
    body.fromBankAccountId ??
    body.from_bank_account_id ??
    body.fromAccountId ??
    body.from_account_id ??
    body.from;
  const to =
    body.toBankAccountId ??
    body.to_bank_account_id ??
    body.toAccountId ??
    body.to_account_id ??
    body.to;
  const fromBankAccountId = requireUuid(from, 'from');
  const toBankAccountId = requireUuid(to, 'to');
  if (fromBankAccountId === toBankAccountId) {
    throw new AppError('VALIDATION_ERROR', 'from and to must be different bank accounts.', {
      layer: 'route/validation',
    });
  }
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  const fee =
    body.fee === undefined || body.fee === null || body.fee === ''
      ? new Decimal(0)
      : money(body.fee, 'fee');
  if (fee.isNegative()) {
    throw new AppError('VALIDATION_ERROR', 'fee cannot be negative.', {
      layer: 'route/validation',
    });
  }
  return {
    fromBankAccountId,
    toBankAccountId,
    amount,
    fee,
    date: parseDate(body.date ?? body.transferDate ?? body.transfer_date, 'date', true),
    reference: optionalText(body.reference, 'reference', 200),
  };
}

export interface TransferView {
  id: string;
  companyId: string;
  number: string;
  transferDate: string;
  fromBankAccountId: string;
  toBankAccountId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: string;
  feeAmount: string;
  reference: string | null;
  journalEntryId: string | null;
  status?: string;
  fromName?: string;
  toName?: string;
  createdAt: unknown;
}

const TRANSFER_VIEW_SQL = `SELECT t.id, t.company_id AS "companyId", t.number,
        t.transfer_date::text AS "transferDate",
        ba_from.id AS "fromBankAccountId", ba_to.id AS "toBankAccountId",
        t.from_account_id AS "fromAccountId", t.to_account_id AS "toAccountId",
        t.amount::text AS amount, t.fee_amount::text AS "feeAmount",
        t.reference, t.journal_entry_id AS "journalEntryId",
        COALESCE(je.status, 'posted') AS status,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ba_from.bank_name, ba_from.account_name)), ''), af.name, '') AS "fromName",
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ba_to.bank_name, ba_to.account_name)), ''), at.name, '') AS "toName",
        t.created_at AS "createdAt"
   FROM bank_transfers t
   LEFT JOIN journal_entries je ON je.id = t.journal_entry_id
   LEFT JOIN bank_accounts ba_from ON ba_from.account_id = t.from_account_id AND ba_from.company_id = t.company_id
   LEFT JOIN bank_accounts ba_to ON ba_to.account_id = t.to_account_id AND ba_to.company_id = t.company_id
   LEFT JOIN accounts af ON af.id = t.from_account_id
   LEFT JOIN accounts at ON at.id = t.to_account_id`;

export async function listTransfers(
  companyId: string,
  limitInput: unknown,
  cursorInput: unknown,
  yearInput?: unknown,
): Promise<{ transfers: TransferView[]; nextCursor: string | null }> {
  const limit = parseLimit(limitInput);
  const cursorText = typeof cursorInput === 'string' ? cursorInput : undefined;
  const cursor = cursorText ? decodeCursor(cursorText) : undefined;
  if (cursor && (!Number.isFinite(Date.parse(cursor.createdAt)) || !uuidPattern.test(cursor.id))) {
    throw new AppError('VALIDATION_ERROR', 'The pagination cursor is invalid.', {
      layer: 'route/validation',
    });
  }
  let year: number | null = null;
  if (yearInput !== undefined && yearInput !== null && yearInput !== '') {
    year = Number(yearInput);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
        layer: 'route/validation',
      });
    }
  }
  const conditions = ['t.company_id = $1'];
  const values: unknown[] = [companyId];
  if (year) {
    values.push(year);
    conditions.push(`EXTRACT(YEAR FROM t.transfer_date) = $${values.length}`);
  }
  if (cursor) {
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(t.created_at, t.id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<TransferView>(
    `${TRANSFER_VIEW_SQL} WHERE ${conditions.join(' AND ')}
       ORDER BY t.created_at DESC, t.id DESC LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodeCursor({ createdAt: (last.createdAt as Date).toISOString(), id: last.id })
      : null;
  return { transfers: page, nextCursor };
}

export async function createTransfer(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<TransferView> {
  const input = parseTransferBody(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const from = await resolveTransferLeg(companyId, input.fromBankAccountId, client);
      const to = await resolveTransferLeg(companyId, input.toBankAccountId, client);
      if (from.accountId === to.accountId) {
        throw new AppError('VALIDATION_ERROR', 'from and to must be different accounts.', {
          layer: 'service',
        });
      }
      if (!from.isActive || !to.isActive) {
        throw new AppError('VALIDATION_ERROR', 'Both accounts must be active.', {
          layer: 'service',
        });
      }
      const number = await nextDocNumber(client, companyId, 'transfer', 'TRF', input.date);
      const inserted = await query<{ id: string }>(
        `INSERT INTO bank_transfers
           (company_id, number, transfer_date, from_account_id, to_account_id,
            amount, fee_amount, reference, created_by)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          companyId,
          number,
          input.date,
          from.accountId,
          to.accountId,
          round2(input.amount),
          round2(input.fee),
          input.reference,
          metadata.actorUserId,
        ],
        client,
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The transfer could not be created.', {
          layer: 'repository/SQL',
        });
      }
      const totalOut = round2(input.amount.plus(input.fee));
      const lines: Record<string, unknown>[] = [
        {
          account: to.accountId,
          debit: round2(input.amount),
          description: 'Bank transfer in',
        },
      ];
      if (input.fee.greaterThan(0)) {
        lines.push({
          systemKey: 'BANK_CHARGES',
          debit: round2(input.fee),
          description: 'Bank transfer fee',
        });
      }
      lines.push({
        account: from.accountId,
        credit: totalOut,
        description: 'Bank transfer out',
      });
      const posted = await postJournal(client, {
        companyId,
        date: input.date,
        memo: input.reference ? `Bank transfer ${number} - ${input.reference}` : `Bank transfer ${number}`,
        sourceType: 'transfer',
        sourceId: id,
        userId: metadata.actorUserId,
        lines,
      });
      await query(
        `UPDATE bank_transfers SET journal_entry_id = $3 WHERE id = $1 AND company_id = $2`,
        [id, companyId, posted.entryId],
        client,
      );
      const view = await query<TransferView>(
        `${TRANSFER_VIEW_SQL} WHERE t.id = $1 AND t.company_id = $2`,
        [id, companyId],
        client,
      );
      const row = view.rows[0];
      if (!row) {
        throw new AppError('INTERNAL', 'The transfer could not be loaded.', {
          layer: 'repository/SQL',
        });
      }
      return row;
    },
  );
}

export async function voidTransfer(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<TransferView> {
  requireUuid(id, 'id');
  const reason = optionalText(body.reason, 'reason', 500) ?? 'Bank transfer cancelled';
  const reversalDate =
    body.date === undefined || body.date === null || body.date === ''
      ? new Date().toISOString().slice(0, 10)
      : parseDate(body.date, 'date', true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{
        id: string;
        journalEntryId: string | null;
      }>(
        `SELECT id, journal_entry_id AS "journalEntryId"
           FROM bank_transfers WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const tr = existing.rows[0];
      if (!tr) {
        throw new AppError('NOT_FOUND', 'The bank transfer was not found.', {
          layer: 'repository/SQL',
        });
      }
      if (tr.journalEntryId) {
        await reverseJournal(client, tr.journalEntryId, {
          date: reversalDate,
          reason,
          userId: metadata.actorUserId,
        });
      }
      const view = await query<TransferView>(
        `${TRANSFER_VIEW_SQL} WHERE t.id = $1 AND t.company_id = $2`,
        [id, companyId],
        client,
      );
      return view.rows[0]!;
    },
  );
}

// ---------- Bank statements ----------

export interface StatementPreview {
  headers: string[];
  mapping: Record<string, string> | null;
  mode: 'amount' | 'debit_credit' | null;
  totalRows: number;
  rows: ParsedStatementRow[];
  errors: StatementRowError[];
}

function mappingInfo(mapping: ColumnMapping | null) {
  if (!mapping) return { mapping: null, mode: null };
  return {
    mapping: mappingToJson(mapping),
    mode: (mapping.amount >= 0 ? 'amount' : 'debit_credit') as 'amount' | 'debit_credit',
  };
}

export async function previewStatement(buffer: Buffer | undefined): Promise<StatementPreview> {
  const text = requireCsvFile(buffer);
  const rows = parseCsv(text);
  if (rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'The CSV file has no rows.', {
      layer: 'route/validation',
    });
  }
  const headers = rows[0]!;
  const mapping = detectMapping(headers);
  const info = mappingInfo(mapping);
  const { parsed, errors } = mapping
    ? parseStatementRows(rows, mapping)
    : { parsed: [], errors: [] };
  return {
    headers,
    mapping: info.mapping,
    mode: info.mode,
    totalRows: rows.length - 1,
    rows: parsed.slice(0, 20),
    errors: errors.slice(0, 200),
  };
}

export interface StatementView {
  id: string;
  companyId: string;
  bankAccountId: string;
  periodStart: string;
  periodEnd: string;
  openingBalance: string;
  closingBalance: string;
  sourceFileKey: string | null;
  importedBy: string | null;
  createdAt: unknown;
}

const statementColumns = `s.id, s.company_id AS "companyId", s.bank_account_id AS "bankAccountId",
  s.period_start::text AS "periodStart", s.period_end::text AS "periodEnd",
  s.opening_balance::text AS "openingBalance", s.closing_balance::text AS "closingBalance",
  s.source_file_key AS "sourceFileKey", s.imported_by AS "importedBy",
  s.created_at AS "createdAt"`;

export async function importStatement(
  companyId: string,
  file: Buffer | undefined,
  fields: Record<string, string>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ statement: StatementView; imported: number; skippedDuplicates: number; failedRows: number }> {
  const bankAccountId = requireUuid(fields.bankAccountId ?? fields.bank_account_id, 'bankAccountId');
  await getBankAccountRow(companyId, bankAccountId);
  const text = requireCsvFile(file);
  const rows = parseCsv(text);
  if (rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'The CSV file has no rows.', {
      layer: 'route/validation',
    });
  }
  const headers = rows[0]!;
  let mapping: ColumnMapping | null = null;
  const mappingRaw = fields.mapping ?? fields.columnMapping ?? fields.column_mapping;
  if (mappingRaw) {
    try {
      mapping = resolveMapping(headers, JSON.parse(mappingRaw));
    } catch {
      mapping = null;
    }
    if (!mapping) {
      throw new AppError('VALIDATION_ERROR', 'The column mapping is invalid for this file.', {
        layer: 'route/validation',
      });
    }
  } else {
    mapping = detectMapping(headers);
    if (!mapping) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Could not auto-detect CSV columns; provide a column mapping.',
        { layer: 'route/validation' },
      );
    }
  }
  const { parsed, errors } = parseStatementRows(rows, mapping);
  await getBankAccount(companyId, bankAccountId);

  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const dates = parsed.map((row) => row.date).sort();
      const periodStart =
        fields.periodStart || fields.period_start || dates[0] || new Date().toISOString().slice(0, 10);
      const periodEnd =
        fields.periodEnd || fields.period_end || dates.at(-1) || periodStart;
      parseDate(periodStart, 'periodStart', true);
      parseDate(periodEnd, 'periodEnd', true);

      const seen = new Set<string>();
      const candidates: ParsedStatementRow[] = [];
      for (const row of parsed) {
        const key = `${row.date}|${row.amount}|${row.reference ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push(row);
      }
      const existing = new Set<string>();
      if (candidates.length > 0) {
        const datesIn = [...new Set(candidates.map((row) => row.date))];
        const amountsIn = [...new Set(candidates.map((row) => row.amount))];
        const found = await query<{ txnDate: string; amount: string; reference: string }>(
          `SELECT txn_date::text AS "txnDate", amount::text AS amount,
                  COALESCE(reference, '') AS reference
             FROM bank_statement_lines
            WHERE company_id = $1 AND bank_account_id = $2
              AND txn_date = ANY($3::date[]) AND amount = ANY($4::numeric[])`,
          [companyId, bankAccountId, datesIn, amountsIn],
          client,
        );
        for (const row of found.rows) {
          existing.add(`${row.txnDate}|${row.amount}|${row.reference}`);
        }
      }
      const fresh = candidates.filter(
        (row) => !existing.has(`${row.date}|${row.amount}|${row.reference ?? ''}`),
      );
      const skippedDuplicates = candidates.length - fresh.length;

      const prevCleared = await query<{ balance: string }>(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS balance
           FROM bank_reconciliation_items i
           JOIN bank_reconciliations r ON r.id = i.reconciliation_id
           JOIN journal_lines jl ON jl.id = i.journal_line_id
           JOIN bank_accounts ba ON ba.account_id = jl.account_id AND ba.company_id = jl.company_id
          WHERE i.company_id = $1 AND ba.id = $2 AND r.status = 'completed'`,
        [companyId, bankAccountId],
        client,
      );
      const prevBalance = new Decimal(prevCleared.rows[0]?.balance ?? '0');
      const lineTotal = fresh.reduce((sum, row) => sum.plus(row.amount), new Decimal(0));
      const rawOpening = fields.openingBalance ?? fields.opening_balance;
      const rawClosing = fields.closingBalance ?? fields.closing_balance;
      const hasOpening = rawOpening !== undefined && rawOpening !== '';
      const hasClosing = rawClosing !== undefined && rawClosing !== '';
      const openingDec = hasOpening ? new Decimal(String(rawOpening)) : prevBalance;
      const closingDec = hasClosing ? new Decimal(String(rawClosing)) : openingDec.plus(lineTotal);

      const statement = await query<{ id: string }>(
        `INSERT INTO bank_statements
           (company_id, bank_account_id, period_start, period_end,
            opening_balance, closing_balance, source_file_key, imported_by)
         VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8)
         RETURNING id`,
        [
          companyId,
          bankAccountId,
          periodStart,
          periodEnd,
          openingDec.toFixed(2),
          closingDec.toFixed(2),
          optionalText(fields.fileName ?? fields.file_name, 'fileName', 300),
          metadata.actorUserId,
        ],
        client,
      );
      const statementId = statement.rows[0]?.id;
      if (!statementId) {
        throw new AppError('INTERNAL', 'The statement could not be created.', {
          layer: 'repository/SQL',
        });
      }
      if (fresh.length > 0) {
        await query(
          `INSERT INTO bank_statement_lines
             (company_id, statement_id, bank_account_id, txn_date, description, reference, amount)
           SELECT $1, $2, $3, t.txn_date::date, t.description, t.reference, t.amount::numeric
             FROM unnest($4::text[], $5::text[], $6::text[], $7::text[])
                  AS t(txn_date, description, reference, amount)`,
          [
            companyId,
            statementId,
            bankAccountId,
            fresh.map((row) => row.date),
            fresh.map((row) => row.description ?? ''),
            fresh.map((row) => row.reference ?? ''),
            fresh.map((row) => row.amount),
          ],
          client,
        );
      }
      const view = await query<StatementView>(
        `SELECT ${statementColumns} FROM bank_statements s
          WHERE s.id = $1 AND s.company_id = $2`,
        [statementId, companyId],
        client,
      );
      return {
        statement: view.rows[0]!,
        imported: fresh.length,
        skippedDuplicates,
        failedRows: errors.length,
      };
    },
  );
}

export async function listStatementLines(
  companyId: string,
  statementId: string,
  statusInput: unknown,
  cursorValue: unknown,
): Promise<{ lines: StatementLineView[]; nextCursor: string | null }> {
  requireUuid(statementId, 'statementId');
  const statement = await query<{ id: string }>(
    `SELECT id FROM bank_statements WHERE id = $1 AND company_id = $2`,
    [statementId, companyId],
  );
  if (!statement.rows[0]) {
    throw new AppError('NOT_FOUND', 'The statement was not found.', {
      layer: 'repository/SQL',
    });
  }
  const conditions = ['l.company_id = $1', 'l.statement_id = $2'];
  const values: unknown[] = [companyId, statementId];
  if (statusInput !== undefined && statusInput !== '') {
    if (!['unmatched', 'matched', 'ignored'].includes(String(statusInput))) {
      throw new AppError('VALIDATION_ERROR', 'status must be unmatched, matched or ignored.', {
        layer: 'route/validation',
      });
    }
    values.push(String(statusInput));
    conditions.push(`l.status = $${values.length}`);
  }
  const limit = parseLimit(undefined);
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(l.txn_date, l.id) > ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<StatementLineView>(
    `SELECT l.id, l.company_id AS "companyId", l.statement_id AS "statementId",
            l.bank_account_id AS "bankAccountId", l.txn_date::text AS "txnDate",
            l.description, l.reference, l.amount::text AS amount, l.status,
            l.matched_journal_line_id AS "matchedJournalLineId",
            je.entry_no AS "matchedEntryNo", jl.description AS "matchedDescription",
            l.created_at AS "createdAt"
       FROM bank_statement_lines l
       LEFT JOIN journal_lines jl ON jl.id = l.matched_journal_line_id
       LEFT JOIN journal_entries je ON je.id = jl.entry_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY l.txn_date, l.id
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.txnDate, id: last.id }) : null;
  return { lines: page, nextCursor };
}

export interface StatementLineView {
  id: string;
  companyId: string;
  statementId: string;
  bankAccountId: string;
  txnDate: string;
  description: string | null;
  reference: string | null;
  amount: string;
  status: string;
  matchedJournalLineId: string | null;
  matchedEntryNo?: string | null;
  matchedDescription?: string | null;
  createdAt: unknown;
}
