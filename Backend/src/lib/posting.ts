import Decimal from 'decimal.js';
import { AppError } from '../errors.js';
import { query, pool, type Queryable } from '../db.js';
import { createCompanyCache } from '../cache.js';
import { listAccounts, accountsCache, type AccountView } from '../modules/accounts/accounts.service.js';

export const reportsCache = createCompanyCache<unknown>({ ttl: 60_000 });

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const sourceTypes = new Set([
  'manual',
  'invoice',
  'bill',
  'payment',
  'expense',
  'transfer',
  'payroll',
  'opening',
  'reversal',
  'bank_adjustment',
]);

export interface JournalLineInput {
  account?: unknown;
  systemKey?: unknown;
  debit?: unknown;
  credit?: unknown;
  contactId?: unknown;
  projectId?: unknown;
  siteId?: unknown;
  description?: unknown;
}

export interface NormalizedJournalLine {
  accountId: string;
  contactId: string | null;
  projectId: string | null;
  siteId: string | null;
  description: string | null;
  debit: string;
  credit: string;
}

export interface PostJournalInput {
  companyId: string;
  date: string;
  memo?: string | null;
  sourceType: string;
  sourceId?: string | null;
  projectId?: string | null;
  siteId?: string | null;
  reversesEntryId?: string | null;
  userId?: string | null;
  status?: 'draft' | 'posted';
  lines: JournalLineInput[];
}

export interface PostedEntry {
  entryId: string;
  entryNo: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a valid id.`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function optionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireUuid(value, field);
}

function optionalText(value: unknown, field: string, max = 2000): string | null {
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

function parseAmount(value: unknown, field: string): Decimal {
  if (value === undefined || value === null || value === '') {
    throw new AppError('VALIDATION_ERROR', `${field} is required.`, { layer: 'route/validation' });
  }
  let amount: Decimal;
  try {
    amount = new Decimal(typeof value === 'number' ? String(value) : (value as string));
  } catch {
    throw new AppError('VALIDATION_ERROR', `${field} must be a number.`, {
      layer: 'route/validation',
    });
  }
  if (!amount.isFinite() || amount.isNegative()) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a non-negative number.`, {
      layer: 'route/validation',
    });
  }
  return amount;
}

export async function getCompanyAccounts(
  companyId: string,
  executor?: Queryable,
): Promise<AccountView[]> {
  return listAccounts(companyId, {}, '{}', executor);
}

export async function normalizeJournalLines(
  companyId: string,
  rawLines: unknown,
  executor: Queryable = pool,
): Promise<NormalizedJournalLine[]> {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'At least one journal line is required.', {
      layer: 'route/validation',
    });
  }
  const chart = await getCompanyAccounts(companyId, executor);
  const byId = new Map(chart.map((account) => [account.id, account]));
  const bySystemKey = new Map(
    chart.filter((account) => account.systemKey).map((account) => [account.systemKey as string, account]),
  );

  const lines: NormalizedJournalLine[] = [];
  for (const [index, raw] of rawLines.entries()) {
    if (!isRecord(raw)) {
      throw new AppError('VALIDATION_ERROR', `Line ${index + 1} must be an object.`, {
        layer: 'route/validation',
      });
    }
    const line = raw as JournalLineInput;
    let account: AccountView | undefined;
    if (line.account !== undefined && line.account !== null && line.account !== '') {
      const accountId = requireUuid(line.account, `lines[${index}].account`);
      account = byId.get(accountId);
      if (!account) {
        throw new AppError('NOT_FOUND', `Account on line ${index + 1} was not found.`, {
          layer: 'repository/SQL',
        });
      }
    } else if (typeof line.systemKey === 'string' && line.systemKey.trim()) {
      account = bySystemKey.get(line.systemKey.trim());
      if (!account) {
        throw new AppError('VALIDATION_ERROR', `Unknown system account "${line.systemKey}".`, {
          layer: 'route/validation',
        });
      }
    } else {
      throw new AppError('VALIDATION_ERROR', `Line ${index + 1} needs an account or systemKey.`, {
        layer: 'route/validation',
      });
    }
    if (!account.isActive) {
      throw new AppError('VALIDATION_ERROR', `Account ${account.code} is inactive.`, {
        layer: 'service',
      });
    }

    const hasDebit = line.debit !== undefined && line.debit !== null && line.debit !== '';
    const hasCredit = line.credit !== undefined && line.credit !== null && line.credit !== '';
    const debit = hasDebit ? parseAmount(line.debit, `lines[${index}].debit`) : new Decimal(0);
    const credit = hasCredit ? parseAmount(line.credit, `lines[${index}].credit`) : new Decimal(0);
    const debitPositive = debit.greaterThan(0);
    const creditPositive = credit.greaterThan(0);
    if (debitPositive === creditPositive) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Line ${index + 1} must have exactly one of debit or credit greater than zero.`,
        { layer: 'route/validation' },
      );
    }
    lines.push({
      accountId: account.id,
      contactId: optionalUuid(line.contactId, `lines[${index}].contactId`),
      projectId: optionalUuid(line.projectId, `lines[${index}].projectId`),
      siteId: optionalUuid(line.siteId, `lines[${index}].siteId`),
      description: optionalText(line.description, `lines[${index}].description`, 500),
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
    });
  }

  const contactIds = [...new Set(lines.map((line) => line.contactId).filter((v): v is string => !!v))];
  if (contactIds.length > 0) {
    const found = await query<{ id: string }>(
      `SELECT id FROM contacts WHERE company_id = $1 AND id = ANY($2::uuid[])`,
      [companyId, contactIds],
      executor,
    );
    const foundIds = new Set(found.rows.map((row) => row.id));
    for (const id of contactIds) {
      if (!foundIds.has(id)) {
        throw new AppError('NOT_FOUND', 'A contact on the journal lines was not found.', {
          layer: 'repository/SQL',
        });
      }
    }
  }
  const projectIds = [...new Set(lines.map((line) => line.projectId).filter((v): v is string => !!v))];
  if (projectIds.length > 0) {
    const found = await query<{ id: string }>(
      `SELECT id FROM projects WHERE company_id = $1 AND id = ANY($2::uuid[])`,
      [companyId, projectIds],
      executor,
    );
    const foundIds = new Set(found.rows.map((row) => row.id));
    for (const id of projectIds) {
      if (!foundIds.has(id)) {
        throw new AppError('NOT_FOUND', 'A project on the journal lines was not found.', {
          layer: 'repository/SQL',
        });
      }
    }
  }
  const siteIds = [...new Set(lines.map((line) => line.siteId).filter((v): v is string => !!v))];
  if (siteIds.length > 0) {
    const found = await query<{ id: string }>(
      `SELECT id FROM sites WHERE company_id = $1 AND id = ANY($2::uuid[])`,
      [companyId, siteIds],
      executor,
    );
    const foundIds = new Set(found.rows.map((row) => row.id));
    for (const id of siteIds) {
      if (!foundIds.has(id)) {
        throw new AppError('NOT_FOUND', 'A site on the journal lines was not found.', {
          layer: 'repository/SQL',
        });
      }
    }
  }
  return lines;
}

export async function insertJournalLines(
  tx: Queryable,
  entryId: string,
  lines: NormalizedJournalLine[],
): Promise<void> {
  if (lines.length === 0) return;
  const params: unknown[] = [entryId];
  const tuples = lines.map((line, index) => {
    const base = 2 + index * 7;
    params.push(
      line.accountId,
      line.contactId,
      line.projectId,
      line.siteId,
      line.description,
      line.debit,
      line.credit,
    );
    return `($1, $${base}, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
  });
  await query(
    `INSERT INTO journal_lines
       (entry_id, account_id, contact_id, project_id, site_id, description, debit, credit)
     VALUES ${tuples.join(', ')}`,
    params,
    tx,
  );
}

export async function postJournal(tx: Queryable, input: PostJournalInput): Promise<PostedEntry> {
  const status = input.status ?? 'posted';
  if (!uuidPattern.test(input.companyId)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company id is required.', {
      layer: 'route/validation',
    });
  }
  if (typeof input.date !== 'string' || !datePattern.test(input.date)) {
    throw new AppError('VALIDATION_ERROR', 'date must be an ISO date (YYYY-MM-DD).', {
      layer: 'route/validation',
    });
  }
  if (!sourceTypes.has(input.sourceType)) {
    throw new AppError('VALIDATION_ERROR', 'sourceType is not supported.', {
      layer: 'route/validation',
    });
  }
  const minLines = status === 'draft' ? 1 : 2;
  if (!Array.isArray(input.lines) || input.lines.length < minLines) {
    throw new AppError(
      'VALIDATION_ERROR',
      status === 'draft'
        ? 'At least one journal line is required.'
        : 'A journal entry needs at least two lines.',
      { layer: 'route/validation' },
    );
  }

  const lines = await normalizeJournalLines(input.companyId, input.lines, tx);
  let totalDebit = new Decimal(0);
  let totalCredit = new Decimal(0);
  for (const line of lines) {
    totalDebit = totalDebit.plus(line.debit);
    totalCredit = totalCredit.plus(line.credit);
  }
  if (status === 'posted' && !totalDebit.equals(totalCredit)) {
    throw new AppError('UNBALANCED', 'Journal entry debits must equal credits.', {
      details: { debit: totalDebit.toFixed(2), credit: totalCredit.toFixed(2) },
      layer: 'service',
    });
  }

  let entryNo: string;
  if (status === 'draft') {
    const draftId = await query<{ no: string }>(
      `SELECT 'DRAFT-' || gen_random_uuid()::text AS no`,
      [],
      tx,
    );
    entryNo = draftId.rows[0]!.no;
  } else {
    const sequence = await query<{ no: string }>(
      `SELECT next_doc_number($1, 'journal', 'JE', $2::date) AS no`,
      [input.companyId, input.date],
      tx,
    );
    const no = sequence.rows[0]?.no;
    if (!no) {
      throw new AppError('INTERNAL', 'The journal entry number could not be generated.', {
        layer: 'repository/SQL',
      });
    }
    entryNo = no;
  }

  const entry = await query<{ id: string }>(
    `INSERT INTO journal_entries
       (company_id, entry_no, entry_date, memo, source_type, source_id,
        project_id, site_id, status, reverses_entry_id, created_by)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      input.companyId,
      entryNo,
      input.date,
      optionalText(input.memo, 'memo', 2000),
      input.sourceType,
      optionalUuid(input.sourceId, 'sourceId'),
      optionalUuid(input.projectId, 'projectId'),
      optionalUuid(input.siteId, 'siteId'),
      status,
      optionalUuid(input.reversesEntryId, 'reversesEntryId'),
      optionalUuid(input.userId, 'userId'),
    ],
    tx,
  );
  const entryId = entry.rows[0]?.id;
  if (!entryId) {
    throw new AppError('INTERNAL', 'The journal entry could not be created.', {
      layer: 'repository/SQL',
    });
  }

  await insertJournalLines(tx, entryId, lines);

  if (status === 'posted') {
    reportsCache.bumpVersion(input.companyId);
    accountsCache.bumpVersion(input.companyId);
  }
  return { entryId, entryNo };
}

export async function postDraftJournal(
  tx: Queryable,
  companyId: string,
  entryId: string,
): Promise<PostedEntry> {
  const existing = await query<{
    id: string;
    status: string;
    entryDate: string;
  }>(
    `SELECT id, status, entry_date::text AS "entryDate"
       FROM journal_entries WHERE id = $1 AND company_id = $2 FOR UPDATE`,
    [entryId, companyId],
    tx,
  );
  const entry = existing.rows[0];
  if (!entry) {
    throw new AppError('NOT_FOUND', 'The journal entry was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (entry.status !== 'draft') {
    throw new AppError('CONFLICT', 'Only draft journal entries can be posted.', {
      details: { status: entry.status },
      layer: 'service',
    });
  }
  const totals = await query<{
    lineCount: number;
    debit: string;
    credit: string;
  }>(
    `SELECT COUNT(*)::int AS "lineCount",
            COALESCE(SUM(debit), 0)::text AS debit,
            COALESCE(SUM(credit), 0)::text AS credit
       FROM journal_lines WHERE entry_id = $1`,
    [entryId],
    tx,
  );
  const row = totals.rows[0];
  if (!row || row.lineCount < 2) {
    throw new AppError('VALIDATION_ERROR', 'A journal entry needs at least two lines.', {
      layer: 'service',
    });
  }
  const debit = new Decimal(row.debit);
  const credit = new Decimal(row.credit);
  if (!debit.equals(credit) || debit.isZero()) {
    throw new AppError('UNBALANCED', 'Journal entry debits must equal credits.', {
      details: { debit: debit.toFixed(2), credit: credit.toFixed(2) },
      layer: 'service',
    });
  }
  const sequence = await query<{ no: string }>(
    `SELECT next_doc_number($1, 'journal', 'JE', $2::date) AS no`,
    [companyId, entry.entryDate],
    tx,
  );
  const entryNo = sequence.rows[0]?.no;
  if (!entryNo) {
    throw new AppError('INTERNAL', 'The journal entry number could not be generated.', {
      layer: 'repository/SQL',
    });
  }
  await query(
    `UPDATE journal_entries SET entry_no = $3, status = 'posted'
      WHERE id = $1 AND company_id = $2`,
    [entryId, companyId, entryNo],
    tx,
  );
  reportsCache.bumpVersion(companyId);
  accountsCache.bumpVersion(companyId);
  return { entryId, entryNo };
}

export async function reverseJournal(
  tx: Queryable,
  entryId: string,
  options: { date: string; reason?: string | null; userId?: string | null },
): Promise<PostedEntry & { reversedEntryId: string }> {
  const existing = await query<{
    id: string;
    companyId: string;
    status: string;
    memo: string | null;
  }>(
    `SELECT id, company_id AS "companyId", status, memo
       FROM journal_entries WHERE id = $1`,
    [entryId],
    tx,
  );
  const original = existing.rows[0];
  if (!original) {
    throw new AppError('NOT_FOUND', 'The journal entry was not found.', { layer: 'repository/SQL' });
  }
  if (original.status !== 'posted') {
    throw new AppError('CONFLICT', 'Only posted entries can be reversed.', {
      details: { status: original.status },
      layer: 'service',
    });
  }
  const lines = await query<{
    accountId: string;
    contactId: string | null;
    projectId: string | null;
    siteId: string | null;
    description: string | null;
    debit: string;
    credit: string;
  }>(
    `SELECT account_id AS "accountId", contact_id AS "contactId",
            project_id AS "projectId", site_id AS "siteId", description,
            debit::text, credit::text
       FROM journal_lines WHERE entry_id = $1
      ORDER BY id`,
    [entryId],
    tx,
  );
  const reason = optionalText(options.reason, 'reason', 500);
  const posted = await postJournal(tx, {
    companyId: original.companyId,
    date: options.date,
    memo: reason ? `Reversal of ${entryId}: ${reason}` : `Reversal of ${entryId}`,
    sourceType: 'reversal',
    reversesEntryId: entryId,
    userId: options.userId ?? null,
    lines: lines.rows.map((line) => ({
      account: line.accountId,
      contactId: line.contactId,
      projectId: line.projectId,
      siteId: line.siteId,
      description: line.description,
      debit: new Decimal(line.credit).greaterThan(0) ? line.credit : undefined,
      credit: new Decimal(line.debit).greaterThan(0) ? line.debit : undefined,
    })),
  });
  // The original and its mirror form a cancelled pair: both are marked void so
  // posted-only report functions see a net-zero effect while the immutable
  // lines remain for audit.
  await query(
    `UPDATE journal_entries SET status = 'void' WHERE id = ANY($1::uuid[])`,
    [[entryId, posted.entryId]],
    tx,
  );
  return { ...posted, reversedEntryId: entryId };
}
