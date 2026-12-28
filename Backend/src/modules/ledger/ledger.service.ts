import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import { runIdempotent } from '../../idempotency.js';
import {
  getCompanyAccounts,
  insertJournalLines,
  normalizeJournalLines,
  postDraftJournal,
  postJournal,
  reportsCache,
  reverseJournal,
  type JournalLineInput,
  type PostedEntry,
} from '../../lib/posting.js';
import type { RequestMetadata } from '../auth/auth.types.js';

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const journalSourceTypes = new Set([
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

function parseDate(value: unknown, field: string, required = false): string {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new AppError('VALIDATION_ERROR', `${field} is required.`, { layer: 'route/validation' });
    }
    return new Date().toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be an ISO date (YYYY-MM-DD).`, {
      layer: 'route/validation',
    });
  }
  return value;
}

export interface JournalEntryFilters {
  from?: string;
  to?: string;
  q?: string;
  sourceType?: string;
  status?: string;
}

const journalStatuses = new Set(['draft', 'posted', 'void']);

function parseOptionalDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return parseDate(value, field, true);
}

export function parseJournalQuery(input: Record<string, unknown>) {
  const filters: JournalEntryFilters = {};
  const from = parseOptionalDate(input.from, 'from');
  const to = parseOptionalDate(input.to, 'to');
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (input.q !== undefined) {
    if (typeof input.q !== 'string' || input.q.length > 200) {
      throw new AppError('VALIDATION_ERROR', 'q must be a string up to 200 chars.', {
        layer: 'route/validation',
      });
    }
    const q = input.q.trim();
    if (q) filters.q = q;
  }
  if (input.sourceType !== undefined) {
    if (typeof input.sourceType !== 'string' || !journalSourceTypes.has(input.sourceType)) {
      throw new AppError('VALIDATION_ERROR', 'sourceType is not supported.', {
        layer: 'route/validation',
      });
    }
    filters.sourceType = input.sourceType;
  }
  if (input.status !== undefined && input.status !== '') {
    if (typeof input.status !== 'string' || !journalStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be draft, posted or void.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
  }
  return { filters, limit: parseLimit(input.limit) };
}

function journalEntryRow() {
  return `e.id, e.entry_no AS "entryNo", e.entry_date::text AS "entryDate",
    e.memo, e.source_type AS "sourceType", e.source_id AS "sourceId",
    e.project_id AS "projectId", e.site_id AS "siteId", e.status,
    e.reverses_entry_id AS "reversesEntryId",
    e.created_by AS "createdBy", e.created_at AS "createdAt",
    (SELECT count(*)::int FROM journal_lines jl WHERE jl.entry_id = e.id) AS "lineCount",
    (SELECT COALESCE(SUM(jl.debit), 0)::text FROM journal_lines jl WHERE jl.entry_id = e.id) AS "totalDebit",
    (SELECT COALESCE(SUM(jl.credit), 0)::text FROM journal_lines jl WHERE jl.entry_id = e.id) AS "totalCredit"`;
}

export async function createJournalEntry(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
  idempotencyKey?: string,
): Promise<PostedEntry & Record<string, unknown>> {
  const date = parseDate(body.date, 'date');
  const memo = optionalText(body.memo, 'memo', 2000);
  const projectId = optionalUuid(body.projectId, 'projectId');
  const siteId = optionalUuid(body.siteId, 'siteId');
  const requestedStatus = body.status === undefined ? 'posted' : body.status;
  if (requestedStatus !== 'draft' && requestedStatus !== 'posted') {
    throw new AppError('VALIDATION_ERROR', 'status must be draft or posted.', {
      layer: 'route/validation',
    });
  }
  const lines = body.lines;
  if (!Array.isArray(lines)) {
    throw new AppError('VALIDATION_ERROR', 'lines must be an array.', { layer: 'route/validation' });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const execute = async () => {
        const posted = await postJournal(client, {
          companyId,
          date,
          memo,
          sourceType: 'manual',
          projectId,
          siteId,
          status: requestedStatus,
          userId: metadata.actorUserId,
          lines: lines as JournalLineInput[],
        });
        const detail = await getJournalEntry(companyId, posted.entryId, client);
        return { ...detail, ...posted };
      };
      if (idempotencyKey) {
        return runIdempotent(client, companyId, idempotencyKey, body, execute);
      }
      return execute();
    },
  );
}

export async function listJournalEntries(
  companyId: string,
  filters: JournalEntryFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ entries: Record<string, unknown>[]; nextCursor: string | null }> {
  const conditions = ['e.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.from) {
    values.push(filters.from);
    conditions.push(`e.entry_date >= $${values.length}::date`);
  }
  if (filters.to) {
    values.push(filters.to);
    conditions.push(`e.entry_date <= $${values.length}::date`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(`(e.entry_no ILIKE $${values.length} OR e.memo ILIKE $${values.length})`);
  }
  if (filters.sourceType) {
    values.push(filters.sourceType);
    conditions.push(`e.source_type = $${values.length}`);
  }
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`e.status = $${values.length}`);
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(e.entry_date, e.id) < ($${values.length - 1}::date, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<Record<string, unknown>>(
    `SELECT ${journalEntryRow()}
       FROM journal_entries e
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.entry_date DESC, e.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1) as { entryDate: string; id: string } | undefined;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.entryDate, id: last.id }) : null;
  return { entries: page, nextCursor };
}

export async function getJournalEntry(
  companyId: string,
  entryId: string,
  executor?: import('../../db.js').Queryable,
): Promise<Record<string, unknown>> {
  requireUuid(entryId, 'id');
  const entry = await query<Record<string, unknown>>(
    `SELECT ${journalEntryRow()},
            (SELECT e2.id FROM journal_entries e2
              WHERE e2.reverses_entry_id = e.id LIMIT 1) AS "reversedById"
       FROM journal_entries e WHERE e.id = $1 AND e.company_id = $2`,
    [entryId, companyId],
    executor,
  );
  const row = entry.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The journal entry was not found.', { layer: 'repository/SQL' });
  }
  const lines = await query<Record<string, unknown>>(
    `SELECT l.id, l.account_id AS "accountId", a.code AS "accountCode",
            a.name AS "accountName", a.type AS "accountType",
            l.contact_id AS "contactId", c.name AS "contactName",
            l.project_id AS "projectId", p.name AS "projectName",
            l.site_id AS "siteId", s.name AS "siteName",
            l.description, l.debit::text AS debit, l.credit::text AS credit
       FROM journal_lines l
       JOIN accounts a ON a.id = l.account_id
       LEFT JOIN contacts c ON c.id = l.contact_id
       LEFT JOIN projects p ON p.id = l.project_id
       LEFT JOIN sites s ON s.id = l.site_id
      WHERE l.entry_id = $1
      ORDER BY l.id`,
    [entryId],
    executor,
  );
  return { ...row, lines: lines.rows };
}

export async function patchJournalEntry(
  companyId: string,
  entryId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<Record<string, unknown>> {
  requireUuid(entryId, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{
        status: string;
        entryDate: string;
        memo: string | null;
        projectId: string | null;
        siteId: string | null;
      }>(
        `SELECT status, entry_date::text AS "entryDate", memo,
                project_id AS "projectId", site_id AS "siteId"
           FROM journal_entries WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [entryId, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The journal entry was not found.', {
          layer: 'repository/SQL',
        });
      }
      if (row.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft journal entries can be edited.', {
          details: { status: row.status },
          layer: 'service',
        });
      }
      const nextDate =
        body.date !== undefined ? parseDate(body.date, 'date', true) : row.entryDate;
      const nextMemo =
        body.memo !== undefined ? optionalText(body.memo, 'memo', 2000) : row.memo;
      const nextProjectId =
        body.projectId !== undefined ? optionalUuid(body.projectId, 'projectId') : row.projectId;
      const nextSiteId =
        body.siteId !== undefined ? optionalUuid(body.siteId, 'siteId') : row.siteId;

      await query(
        `UPDATE journal_entries
            SET entry_date = $3::date, memo = $4, project_id = $5, site_id = $6
          WHERE id = $1 AND company_id = $2`,
        [entryId, companyId, nextDate, nextMemo, nextProjectId, nextSiteId],
        client,
      );

      if (body.lines !== undefined) {
        if (!Array.isArray(body.lines) || body.lines.length < 1) {
          throw new AppError('VALIDATION_ERROR', 'At least one journal line is required.', {
            layer: 'route/validation',
          });
        }
        const normalized = await normalizeJournalLines(companyId, body.lines, client);
        await query(`DELETE FROM journal_lines WHERE entry_id = $1`, [entryId], client);
        await insertJournalLines(client, entryId, normalized);
      } else if (nextDate !== row.entryDate) {
        await query(
          `UPDATE journal_lines SET entry_date = $2::date WHERE entry_id = $1`,
          [entryId, nextDate],
          client,
        );
      }

      return getJournalEntry(companyId, entryId, client);
    },
  );
}

export async function postJournalEntry(
  companyId: string,
  entryId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<Record<string, unknown>> {
  requireUuid(entryId, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const posted = await postDraftJournal(client, companyId, entryId);
      const detail = await getJournalEntry(companyId, entryId, client);
      return { ...detail, ...posted };
    },
  );
}

export async function deleteJournalEntry(
  companyId: string,
  entryId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(entryId, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM journal_entries WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [entryId, companyId],
        client,
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The journal entry was not found.', {
          layer: 'repository/SQL',
        });
      }
      if (row.status !== 'draft') {
        throw new AppError(
          'CONFLICT',
          'Only draft journal entries can be deleted; post a reversal instead.',
          { details: { status: row.status }, layer: 'service' },
        );
      }
      await query(
        `DELETE FROM attachments WHERE company_id = $1 AND entity_type = 'journal_entry' AND entity_id = $2`,
        [companyId, entryId],
        client,
      );
      await query(`DELETE FROM journal_lines WHERE entry_id = $1`, [entryId], client);
      await query(`DELETE FROM journal_entries WHERE id = $1 AND company_id = $2`, [entryId, companyId], client);
    },
  );
}

export async function reverseJournalEntry(
  companyId: string,
  entryId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PostedEntry & { reversedEntryId: string }> {
  requireUuid(entryId, 'id');
  const date = parseDate(body.date, 'date', true);
  const reason = optionalText(body.reason, 'reason', 500);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const owner = await query<{ id: string }>(
        `SELECT id FROM journal_entries WHERE id = $1 AND company_id = $2`,
        [entryId, companyId],
        client,
      );
      if (!owner.rows[0]) {
        throw new AppError('NOT_FOUND', 'The journal entry was not found.', {
          layer: 'repository/SQL',
        });
      }
      const reversed = await reverseJournal(client, entryId, {
        date,
        reason,
        userId: metadata.actorUserId,
      });
      const detail = await getJournalEntry(companyId, reversed.entryId, client);
      return { ...detail, ...reversed };
    },
  );
}

/** Removes every opening-balance entry: drafts are deleted, posted entries are reversed. */
async function clearOpeningEntries(
  client: Queryable,
  companyId: string,
  reversalDate: string,
  userId: string | null,
): Promise<number> {
  const existing = await query<{ id: string; status: string }>(
    `SELECT id, status FROM journal_entries
      WHERE company_id = $1 AND source_type = 'opening'
      ORDER BY created_at, id`,
    [companyId],
    client,
  );
  let cleared = 0;
  for (const entry of existing.rows) {
    if (entry.status === 'draft') {
      await query(
        `DELETE FROM attachments WHERE company_id = $1 AND entity_type = 'journal_entry' AND entity_id = $2`,
        [companyId, entry.id],
        client,
      );
      await query(`DELETE FROM journal_lines WHERE entry_id = $1`, [entry.id], client);
      await query(`DELETE FROM journal_entries WHERE id = $1`, [entry.id], client);
      cleared += 1;
    } else if (entry.status === 'posted') {
      await reverseJournal(client, entry.id, {
        date: reversalDate,
        reason: 'Opening balances replaced',
        userId,
      });
      cleared += 1;
    }
  }
  return cleared;
}

export async function postOpeningBalances(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PostedEntry & Record<string, unknown>> {
  const date = parseDate(body.date, 'date');
  const replace = body.replace === true;
  const requestedStatus = body.status === undefined ? 'posted' : body.status;
  if (requestedStatus !== 'draft' && requestedStatus !== 'posted') {
    throw new AppError('VALIDATION_ERROR', 'status must be draft or posted.', {
      layer: 'route/validation',
    });
  }
  const lines = body.lines;
  if (!Array.isArray(lines)) {
    throw new AppError('VALIDATION_ERROR', 'lines must be an array.', { layer: 'route/validation' });
  }
  const normalized = await normalizeJournalLines(companyId, lines);
  let totalDebit = new Decimal(0);
  let totalCredit = new Decimal(0);
  for (const line of normalized) {
    totalDebit = totalDebit.plus(line.debit);
    totalCredit = totalCredit.plus(line.credit);
  }
  const difference = totalDebit.minus(totalCredit);
  const chart = await getCompanyAccounts(companyId);
  const equity = chart.find((account) => account.systemKey === 'OPENING_EQUITY');
  if (!equity) {
    throw new AppError('INTERNAL', 'The opening equity account is not configured.', {
      layer: 'repository/SQL',
    });
  }
  if (!equity.isActive) {
    throw new AppError('VALIDATION_ERROR', 'The opening equity account is inactive.', {
      layer: 'service',
    });
  }
  const toInput = (line: (typeof normalized)[number]): JournalLineInput => ({
    account: line.accountId,
    contactId: line.contactId,
    projectId: line.projectId,
    siteId: line.siteId,
    description: line.description,
    debit: line.debit !== '0.00' ? line.debit : undefined,
    credit: line.credit !== '0.00' ? line.credit : undefined,
  });
  const allLines: JournalLineInput[] = normalized.map(toInput);
  if (difference.isZero()) {
    // already balanced; post as-is
  } else if (difference.isPositive()) {
    allLines.push({
      account: equity.id,
      credit: difference.abs().toFixed(2),
      description: 'Opening balance equity',
    });
  } else {
    allLines.push({
      account: equity.id,
      debit: difference.abs().toFixed(2),
      description: 'Opening balance equity',
    });
  }
  const memo = optionalText(body.memo, 'memo', 2000) ?? 'Opening balances';
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      if (replace) {
        await clearOpeningEntries(client, companyId, date, metadata.actorUserId);
      }
      const posted = await postJournal(client, {
        companyId,
        date,
        memo,
        sourceType: 'opening',
        status: requestedStatus,
        userId: metadata.actorUserId,
        lines: allLines,
      });
      const detail = await getJournalEntry(companyId, posted.entryId, client);
      return { ...detail, ...posted };
    },
  );
}

export async function deleteOpeningBalances(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ cleared: number }> {
  const date =
    body.date !== undefined && body.date !== null && body.date !== ''
      ? parseDate(body.date, 'date', true)!
      : new Date().toISOString().slice(0, 10);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const cleared = await clearOpeningEntries(client, companyId, date, metadata.actorUserId);
      if (cleared === 0) {
        throw new AppError('NOT_FOUND', 'No opening balances were found to remove.', {
          layer: 'repository/SQL',
        });
      }
      return { cleared };
    },
  );
}

interface LedgerLineRow {
  id: string;
  entryDate: string;
  entryNo: string;
  memo: string | null;
  sourceType: string;
  sourceId: string | null;
  description: string | null;
  debit: string;
  credit: string;
  runningBalance: string;
  status?: string;
  accountCode?: string;
  accountName?: string;
  contactName?: string;
  projectName?: string;
  siteName?: string;
}

interface LedgerFilters {
  from?: string;
  to?: string;
}

export function parseLedgerFilters(input: Record<string, unknown>): {
  filters: LedgerFilters;
  limit: number;
} {
  const filters: LedgerFilters = {};
  if (input.from !== undefined && input.from !== null && input.from !== '') {
    filters.from = parseDate(input.from, 'from', true);
  }
  if (input.to !== undefined && input.to !== null && input.to !== '') {
    filters.to = parseDate(input.to, 'to', true);
  }
  return { filters, limit: parseLimit(input.limit) };
}

async function ledgerPage(
  companyId: string,
  scopeColumn: 'account_id' | 'contact_id' | 'project_id',
  scopeId: string,
  siteId: string | null,
  filters: LedgerFilters,
  limit: number,
  cursorValue: unknown,
  extraSelect = '',
  extraJoins = '',
): Promise<{ lines: LedgerLineRow[]; nextCursor: string | null; openingBalance: string }> {
  const opening = await query<{ balance: string }>(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS balance
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.company_id = $1 AND l.${scopeColumn} = $2
        AND e.status = 'posted'
        AND ($3::date IS NOT NULL AND l.entry_date < $3::date)
        AND ($4::uuid IS NULL OR l.site_id = $4::uuid)`,
    [companyId, scopeId, filters.from ?? null, siteId],
  );
  const openingBalance = opening.rows[0]?.balance ?? '0';

  const values: unknown[] = [
    companyId,
    scopeId,
    openingBalance,
    filters.from ?? null,
    filters.to ?? null,
    siteId,
  ];
  let cursorClause = '';
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    cursorClause = `AND ("entryDate"::date, id) > ($7::date, $8::uuid)`;
  }
  values.push(limit + 1);
  const result = await query<LedgerLineRow>(
    `SELECT * FROM (
       SELECT l.id, l.entry_date::text AS "entryDate", e.entry_no AS "entryNo",
              e.memo, e.source_type AS "sourceType", e.source_id AS "sourceId",
              e.status, l.description, l.debit::text AS debit, l.credit::text AS credit,
              ($3::numeric + SUM(l.debit - l.credit) OVER (ORDER BY l.entry_date, l.id))::text
                AS "runningBalance"${extraSelect}
         FROM journal_lines l
         JOIN journal_entries e ON e.id = l.entry_id${extraJoins}
        WHERE l.company_id = $1 AND l.${scopeColumn} = $2
          AND e.status = 'posted'
          AND ($4::date IS NULL OR l.entry_date >= $4::date)
          AND ($5::date IS NULL OR l.entry_date <= $5::date)
          AND ($6::uuid IS NULL OR l.site_id = $6::uuid)
     ) page
     WHERE TRUE ${cursorClause}
     ORDER BY "entryDate", id
     LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.entryDate, id: last.id }) : null;
  return { lines: page, nextCursor, openingBalance };
}

export async function accountLedger(
  companyId: string,
  accountId: string,
  filters: LedgerFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ account: Record<string, unknown>; openingBalance: string; lines: LedgerLineRow[]; nextCursor: string | null }> {
  requireUuid(accountId, 'accountId');
  const account = await query<Record<string, unknown>>(
    `SELECT id, code, name, type FROM accounts WHERE id = $1 AND company_id = $2`,
    [accountId, companyId],
  );
  if (!account.rows[0]) {
    throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
  }
  const result = await ledgerPage(
    companyId,
    'account_id',
    accountId,
    null,
    filters,
    limit,
    cursorValue,
  );
  return { account: account.rows[0], ...result };
}

export async function contactLedger(
  companyId: string,
  contactId: string,
  filters: LedgerFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ contact: Record<string, unknown>; openingBalance: string; lines: LedgerLineRow[]; nextCursor: string | null }> {
  requireUuid(contactId, 'contactId');
  const contact = await query<Record<string, unknown>>(
    `SELECT id, name, type FROM contacts WHERE id = $1 AND company_id = $2`,
    [contactId, companyId],
  );
  if (!contact.rows[0]) {
    throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
  }
  const result = await ledgerPage(
    companyId,
    'contact_id',
    contactId,
    null,
    filters,
    limit,
    cursorValue,
    `, a.code AS "accountCode", a.name AS "accountName"`,
    ` JOIN accounts a ON a.id = l.account_id`,
  );
  return { contact: contact.rows[0], ...result };
}

export async function projectLedger(
  companyId: string,
  projectId: string,
  siteIdInput: unknown,
  filters: LedgerFilters,
  limit: number,
  cursorValue: unknown,
): Promise<{ project: Record<string, unknown>; openingBalance: string; lines: LedgerLineRow[]; nextCursor: string | null }> {
  requireUuid(projectId, 'projectId');
  const siteId = optionalUuid(siteIdInput, 'siteId');
  const project = await query<Record<string, unknown>>(
    `SELECT id, code, name FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  if (!project.rows[0]) {
    throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
  }
  if (siteId) {
    const site = await query<{ id: string }>(
      `SELECT id FROM sites WHERE id = $1 AND project_id = $2 AND company_id = $3`,
      [siteId, projectId, companyId],
    );
    if (!site.rows[0]) {
      throw new AppError('NOT_FOUND', 'The site was not found for this project.', {
        layer: 'repository/SQL',
      });
    }
  }
  const result = await ledgerPage(
    companyId,
    'project_id',
    projectId,
    siteId,
    filters,
    limit,
    cursorValue,
    `, a.code AS "accountCode", a.name AS "accountName", s.name AS "siteName"`,
    ` JOIN accounts a ON a.id = l.account_id LEFT JOIN sites s ON s.id = l.site_id`,
  );
  return { project: project.rows[0], ...result };
}

export async function trialBalance(
  companyId: string,
  asOfInput: unknown,
  projectIdInput: unknown,
): Promise<Record<string, unknown>> {
  const asOf = parseDate(asOfInput, 'asOf', true);
  const projectId = optionalUuid(projectIdInput, 'projectId');
  if (projectId) {
    const project = await query<{ id: string }>(
      `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
      [projectId, companyId],
    );
    if (!project.rows[0]) {
      throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
    }
  }
  const cacheKey = JSON.stringify({ asOf, projectId });
  const cached = reportsCache.get(companyId, cacheKey) as Record<string, unknown> | undefined;
  if (cached) return cached;
  const result = await query<{
    accountId: string;
    code: string;
    name: string;
    type: string;
    debit: string;
    credit: string;
  }>(`SELECT * FROM fn_trial_balance($1, $2::date, $3::uuid)`, [
    companyId,
    asOf,
    projectId,
  ]);
  let totalDebit = new Decimal(0);
  let totalCredit = new Decimal(0);
  const accounts = result.rows.map((row) => {
    totalDebit = totalDebit.plus(row.debit);
    totalCredit = totalCredit.plus(row.credit);
    return { ...row };
  });
  const response = {
    asOf,
    projectId,
    accounts,
    totals: { debit: totalDebit.toFixed(2), credit: totalCredit.toFixed(2) },
    isBalanced: totalDebit.equals(totalCredit),
  };
  reportsCache.set(companyId, cacheKey, response);
  return response;
}
