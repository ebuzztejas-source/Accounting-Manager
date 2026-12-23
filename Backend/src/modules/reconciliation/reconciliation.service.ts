import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { pool, query, withTx, type Queryable } from '../../db.js';
import { postJournal } from '../../lib/posting.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  optionalText,
  optionalUuid,
  parseDate,
  requireUuid,
} from '../sales/common.js';
import { getBankAccount } from '../banking/banking.service.js';

export interface ReconciliationView {
  id: string;
  companyId: string;
  bankAccountId: string;
  statementId: string | null;
  asOfDate: string;
  statementBalance: string;
  bookBalance: string;
  difference: string;
  status: string;
  completedBy: string | null;
  completedAt: unknown;
  createdBy: string | null;
  createdAt: unknown;
}

const recColumns = `r.id, r.company_id AS "companyId", r.bank_account_id AS "bankAccountId",
  r.statement_id AS "statementId", r.as_of_date::text AS "asOfDate",
  r.statement_balance::text AS "statementBalance", r.book_balance::text AS "bookBalance",
  r.difference::text AS difference, r.status,
  r.completed_by AS "completedBy", r.completed_at AS "completedAt",
  r.created_by AS "createdBy", r.created_at AS "createdAt"`;

async function getRecRow(
  companyId: string,
  id: string,
  executor?: Queryable,
  forUpdate = false,
): Promise<ReconciliationView> {
  requireUuid(id, 'id');
  const result = await query<ReconciliationView>(
    `SELECT ${recColumns} FROM bank_reconciliations r
      WHERE r.id = $1 AND r.company_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The reconciliation was not found.', {
      layer: 'repository/SQL',
    });
  }
  return row;
}

/** Signed sum (debit - credit) of journal lines already reconciled for this bank account. */
async function previouslyReconciledSum(
  executor: Queryable,
  companyId: string,
  bankAccountId: string,
  excludeRecId: string | null,
): Promise<Decimal> {
  const result = await query<{ balance: string }>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS balance
       FROM bank_reconciliation_items i
       JOIN bank_reconciliations r ON r.id = i.reconciliation_id
       JOIN journal_lines jl ON jl.id = i.journal_line_id
       JOIN bank_accounts ba ON ba.account_id = jl.account_id AND ba.company_id = jl.company_id
      WHERE i.company_id = $1 AND ba.id = $2
        AND r.status = 'completed'
        AND ($3::uuid IS NULL OR r.id <> $3::uuid)`,
    [companyId, bankAccountId, excludeRecId],
    executor,
  );
  return new Decimal(result.rows[0]?.balance ?? '0');
}

async function currentRecSum(
  executor: Queryable,
  companyId: string,
  recId: string,
): Promise<Decimal> {
  const result = await query<{ balance: string }>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS balance
       FROM bank_reconciliation_items i
       JOIN journal_lines jl ON jl.id = i.journal_line_id
      WHERE i.company_id = $1 AND i.reconciliation_id = $2`,
    [companyId, recId],
    executor,
  );
  return new Decimal(result.rows[0]?.balance ?? '0');
}

async function bookBalance(
  executor: Queryable,
  companyId: string,
  bankAccountId: string,
  asOfDate: string,
): Promise<Decimal> {
  const result = await query<{ balance: string }>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS balance
       FROM journal_lines jl
       JOIN journal_entries e ON e.id = jl.entry_id
       JOIN bank_accounts ba ON ba.account_id = jl.account_id AND ba.company_id = jl.company_id
      WHERE jl.company_id = $1 AND ba.id = $2
        AND e.status = 'posted' AND jl.entry_date <= $3::date`,
    [companyId, bankAccountId, asOfDate],
    executor,
  );
  return new Decimal(result.rows[0]?.balance ?? '0');
}

export interface RecSummary extends ReconciliationView {
  clearedBalance: string;
  difference: string;
  counts: {
    matchedItems: number;
    unmatchedStatementLines: number;
    outstandingLedgerLines: number;
  };
}

async function summarize(
  executor: Queryable,
  companyId: string,
  rec: ReconciliationView,
): Promise<RecSummary> {
  const prev = await previouslyReconciledSum(executor, companyId, rec.bankAccountId, rec.id);
  const own = await currentRecSum(executor, companyId, rec.id);
  const cleared = prev.plus(own);
  const difference = new Decimal(rec.statementBalance).minus(cleared);

  const counts = await query<{
    matchedItems: string;
    unmatchedStatementLines: string;
    outstandingLedgerLines: string;
  }>(
    `SELECT
       (SELECT count(*) FROM bank_reconciliation_items i
         WHERE i.company_id = $1 AND i.reconciliation_id = $2)::text AS "matchedItems",
       (SELECT count(*) FROM bank_statement_lines l
         WHERE l.company_id = $1
           AND ($3::uuid IS NOT NULL AND l.statement_id = $3::uuid)
           AND l.status = 'unmatched')::text AS "unmatchedStatementLines",
       (SELECT count(*) FROM journal_lines jl
          JOIN journal_entries e ON e.id = jl.entry_id
          JOIN bank_accounts ba ON ba.account_id = jl.account_id AND ba.company_id = jl.company_id
         WHERE jl.company_id = $1 AND ba.id = $4
           AND e.status = 'posted' AND jl.entry_date <= $5::date
           AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_items i WHERE i.journal_line_id = jl.id)
       )::text AS "outstandingLedgerLines"`,
    [companyId, rec.id, rec.statementId, rec.bankAccountId, rec.asOfDate],
    executor,
  );
  const row = counts.rows[0];
  return {
    ...rec,
    clearedBalance: cleared.toFixed(2),
    difference: difference.toFixed(2),
    counts: {
      matchedItems: Number(row?.matchedItems ?? 0),
      unmatchedStatementLines: Number(row?.unmatchedStatementLines ?? 0),
      outstandingLedgerLines: Number(row?.outstandingLedgerLines ?? 0),
    },
  };
}

export async function listReconciliations(
  companyId: string,
): Promise<ReconciliationView[]> {
  const result = await query<ReconciliationView>(
    `SELECT ${recColumns} FROM bank_reconciliations r
      WHERE r.company_id = $1
      ORDER BY r.created_at DESC
      LIMIT 200`,
    [companyId],
  );
  return result.rows;
}

export async function getReconciliation(
  companyId: string,
  id: string,
): Promise<RecSummary> {
  const rec = await getRecRow(companyId, id);
  return summarize(pool, companyId, rec);
}

export async function createReconciliation(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RecSummary> {
  const bankAccountId = requireUuid(body.bankAccountId ?? body.bank_account_id, 'bankAccountId');
  const statementId = optionalUuid(body.statementId ?? body.statement_id, 'statementId');
  const asOfDate = parseDate(body.asOfDate ?? body.as_of_date, 'asOfDate', true);
  const rawBalance = body.statementBalance ?? body.statement_balance;
  if (rawBalance === undefined || rawBalance === null || rawBalance === '') {
    throw new AppError('VALIDATION_ERROR', 'statementBalance is required.', {
      layer: 'route/validation',
    });
  }
  let statementBalance: Decimal;
  try {
    statementBalance = new Decimal(String(rawBalance));
  } catch {
    throw new AppError('VALIDATION_ERROR', 'statementBalance must be a number.', {
      layer: 'route/validation',
    });
  }
  if (!statementBalance.isFinite()) {
    throw new AppError('VALIDATION_ERROR', 'statementBalance must be a number.', {
      layer: 'route/validation',
    });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await getBankAccount(companyId, bankAccountId, client);
      if (statementId) {
        const statement = await query<{ id: string }>(
          `SELECT id FROM bank_statements
            WHERE id = $1 AND company_id = $2 AND bank_account_id = $3`,
          [statementId, companyId, bankAccountId],
          client,
        );
        if (!statement.rows[0]) {
          throw new AppError('NOT_FOUND', 'The statement was not found for this bank account.', {
            layer: 'repository/SQL',
          });
        }
      }
      const prev = await previouslyReconciledSum(client, companyId, bankAccountId, null);
      const book = await bookBalance(client, companyId, bankAccountId, asOfDate);
      const difference = statementBalance.minus(prev);
      const inserted = await query<{ id: string }>(
        `INSERT INTO bank_reconciliations
           (company_id, bank_account_id, statement_id, as_of_date,
            statement_balance, book_balance, difference, created_by)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)
         RETURNING id`,
        [
          companyId,
          bankAccountId,
          statementId,
          asOfDate,
          statementBalance.toFixed(2),
          book.toFixed(2),
          difference.toFixed(2),
          metadata.actorUserId,
        ],
        client,
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        throw new AppError('INTERNAL', 'The reconciliation could not be created.', {
          layer: 'repository/SQL',
        });
      }
      const rec = await getRecRow(companyId, id, client);
      return summarize(client, companyId, rec);
    },
  );
}

// ---------- Auto-match suggestions ----------

interface CandidateRow {
  id: string;
  entryDate: string;
  entryNo: string;
  memo: string | null;
  description: string | null;
  debit: string;
  credit: string;
}

interface StatementCandidate {
  id: string;
  txnDate: string;
  reference: string | null;
  description: string | null;
  amount: string;
}

function tokenize(value: string | null | undefined): Set<string> {
  const tokens = new Set<string>();
  if (!value) return tokens;
  for (const token of value.toLowerCase().split(/[^a-z0-9]+/)) {
    if (token.length >= 3) tokens.add(token);
  }
  return tokens;
}

function referenceScore(reference: string | null, text: string | null): number {
  if (!reference || !text) return 0;
  const ref = reference.trim().toLowerCase();
  const hay = text.toLowerCase();
  if (!ref) return 0;
  if (hay.includes(ref)) return 20;
  const a = tokenize(reference);
  const b = tokenize(text);
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap += 1;
  const jaccard = overlap / (a.size + b.size - overlap);
  return Math.round(jaccard * 20 * 10) / 10;
}

function dateScore(txnDate: string, entryDate: string): { days: number; score: number } {
  const a = Date.parse(`${txnDate}T00:00:00Z`);
  const b = Date.parse(`${entryDate}T00:00:00Z`);
  const days = Math.abs(Math.round((a - b) / 86_400_000));
  return { days, score: Math.max(0, 20 - days * 4) };
}

async function unmatchedStatementLines(
  executor: Queryable,
  companyId: string,
  rec: ReconciliationView,
): Promise<StatementCandidate[]> {
  const result = await query<StatementCandidate>(
    `SELECT l.id, l.txn_date::text AS "txnDate", l.reference, l.description,
            l.amount::text AS amount
       FROM bank_statement_lines l
      WHERE l.company_id = $1 AND l.bank_account_id = $2 AND l.status = 'unmatched'
        AND ($3::uuid IS NULL OR l.statement_id = $3::uuid)
      ORDER BY l.txn_date, l.id`,
    [companyId, rec.bankAccountId, rec.statementId],
    executor,
  );
  return result.rows;
}

async function unreconciledLedgerLines(
  executor: Queryable,
  companyId: string,
  bankAccountId: string,
  asOfDate: string,
): Promise<CandidateRow[]> {
  const result = await query<CandidateRow>(
    `SELECT jl.id, jl.entry_date::text AS "entryDate", e.entry_no AS "entryNo",
            e.memo, jl.description, jl.debit::text AS debit, jl.credit::text AS credit
       FROM journal_lines jl
       JOIN journal_entries e ON e.id = jl.entry_id
       JOIN bank_accounts ba ON ba.account_id = jl.account_id AND ba.company_id = jl.company_id
      WHERE jl.company_id = $1 AND ba.id = $2
        AND e.status = 'posted' AND jl.entry_date <= $3::date
        AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_items i WHERE i.journal_line_id = jl.id)
      ORDER BY jl.entry_date, jl.id`,
    [companyId, bankAccountId, asOfDate],
    executor,
  );
  return result.rows;
}

export interface Suggestion {
  statementLineId: string;
  txnDate: string;
  amount: string;
  candidates: Array<{
    journalLineId: string;
    entryNo: string;
    entryDate: string;
    description: string | null;
    amount: string;
    score: number;
  }>;
}

export async function getSuggestions(
  companyId: string,
  id: string,
  autoApply: boolean,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ suggestions: Suggestion[]; applied: number }> {
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const rec = await getRecRow(companyId, id, client, true);
      if (rec.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'A completed reconciliation cannot be edited.', {
          layer: 'service',
        });
      }
      const [statementLines, ledgerLines] = await Promise.all([
        unmatchedStatementLines(client, companyId, rec),
        unreconciledLedgerLines(client, companyId, rec.bankAccountId, rec.asOfDate),
      ]);
      const suggestions: Suggestion[] = [];
      let applied = 0;
      for (const line of statementLines) {
        const amount = new Decimal(line.amount);
        const scored: Suggestion['candidates'] = [];
        for (const candidate of ledgerLines) {
          const signed = new Decimal(candidate.debit).minus(candidate.credit);
          if (!signed.equals(amount)) continue;
          const { days, score: dScore } = dateScore(line.txnDate, candidate.entryDate);
          if (days > 5) continue;
          const text = [candidate.description, candidate.memo].filter(Boolean).join(' ');
          const rScore = referenceScore(line.reference ?? line.description, text);
          const score = Math.round((60 + dScore + rScore) * 10) / 10;
          scored.push({
            journalLineId: candidate.id,
            entryNo: candidate.entryNo,
            entryDate: candidate.entryDate,
            description: candidate.description ?? candidate.memo,
            amount: signed.toFixed(2),
            score,
          });
        }
        scored.sort((a, b) => b.score - a.score);
        const top = scored.slice(0, 3);
        if (top.length > 0) {
          suggestions.push({
            statementLineId: line.id,
            txnDate: line.txnDate,
            amount: line.amount,
            candidates: top,
          });
        }
        if (autoApply && top[0] && top[0].score >= 90) {
          await applyMatch(client, companyId, rec, line.id, top[0].journalLineId);
          applied += 1;
          ledgerLines.splice(
            ledgerLines.findIndex((c) => c.id === top[0]!.journalLineId),
            1,
          );
        }
      }
      return { suggestions, applied };
    },
  );
}

async function applyMatch(
  executor: Queryable,
  companyId: string,
  rec: ReconciliationView,
  statementLineId: string,
  journalLineId: string,
): Promise<void> {
  await executor.query(
    `INSERT INTO bank_reconciliation_items
       (reconciliation_id, company_id, journal_line_id, statement_line_id)
     VALUES ($1, $2, $3, $4)`,
    [rec.id, companyId, journalLineId, statementLineId],
  );
  await executor.query(
    `UPDATE bank_statement_lines
        SET status = 'matched', matched_journal_line_id = $3
      WHERE id = $1 AND company_id = $2`,
    [statementLineId, companyId, journalLineId],
  );
}

async function assertLineEligible(
  executor: Queryable,
  companyId: string,
  rec: ReconciliationView,
  statementLineId: string,
): Promise<void> {
  requireUuid(statementLineId, 'statementLineId');
  const line = await query<{ id: string; status: string }>(
    `SELECT id, status FROM bank_statement_lines
      WHERE id = $1 AND company_id = $2 AND bank_account_id = $3
        AND ($4::uuid IS NULL OR statement_id = $4::uuid)`,
    [statementLineId, companyId, rec.bankAccountId, rec.statementId],
    executor,
  );
  const row = line.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The statement line was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (row.status !== 'unmatched') {
    throw new AppError('CONFLICT', 'The statement line is already matched.', {
      layer: 'service',
    });
  }
}

async function assertJournalLineEligible(
  executor: Queryable,
  companyId: string,
  bankAccountId: string,
  journalLineId: string,
): Promise<void> {
  requireUuid(journalLineId, 'journalLineId');
  const line = await query<{ id: string; accountId: string; status: string }>(
    `SELECT jl.id, jl.account_id AS "accountId", e.status
       FROM journal_lines jl JOIN journal_entries e ON e.id = jl.entry_id
      WHERE jl.id = $1 AND jl.company_id = $2`,
    [journalLineId, companyId],
    executor,
  );
  const row = line.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The journal line was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (row.status !== 'posted') {
    throw new AppError('CONFLICT', 'The journal line belongs to a cancelled entry.', {
      layer: 'service',
    });
  }
  const bank = await query<{ accountId: string }>(
    `SELECT account_id AS "accountId" FROM bank_accounts
      WHERE id = $1 AND company_id = $2`,
    [bankAccountId, companyId],
    executor,
  );
  if (bank.rows[0]?.accountId !== row.accountId) {
    throw new AppError(
      'VALIDATION_ERROR',
      'The journal line does not belong to this bank account.',
      { layer: 'service' },
    );
  }
  const existing = await query<{ id: string }>(
    `SELECT id FROM bank_reconciliation_items WHERE journal_line_id = $1`,
    [journalLineId],
    executor,
  );
  if (existing.rows[0]) {
    throw new AppError('CONFLICT', 'The journal line is already reconciled.', {
      layer: 'service',
    });
  }
}

export async function matchLines(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RecSummary> {
  const statementLineId = requireUuid(body.statementLineId ?? body.statement_line_id, 'statementLineId');
  const journalLineId = requireUuid(body.journalLineId ?? body.journal_line_id, 'journalLineId');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const rec = await getRecRow(companyId, id, client, true);
      if (rec.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'A completed reconciliation cannot be edited.', {
          layer: 'service',
        });
      }
      await assertLineEligible(client, companyId, rec, statementLineId);
      await assertJournalLineEligible(client, companyId, rec.bankAccountId, journalLineId);
      try {
        await query(
          `INSERT INTO bank_reconciliation_items
             (reconciliation_id, company_id, journal_line_id, statement_line_id)
           VALUES ($1, $2, $3, $4)`,
          [rec.id, companyId, journalLineId, statementLineId],
          client,
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw new AppError('CONFLICT', 'The journal line is already reconciled.', {
            layer: 'repository/SQL',
          });
        }
        throw error;
      }
      await query(
        `UPDATE bank_statement_lines
            SET status = 'matched', matched_journal_line_id = $3
          WHERE id = $1 AND company_id = $2`,
        [statementLineId, companyId, journalLineId],
        client,
      );
      return summarize(client, companyId, rec);
    },
  );
}

export async function unmatchItem(
  companyId: string,
  id: string,
  itemId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RecSummary> {
  requireUuid(itemId, 'itemId');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const rec = await getRecRow(companyId, id, client, true);
      if (rec.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'A completed reconciliation cannot be edited.', {
          layer: 'service',
        });
      }
      const item = await query<{ id: string; journalLineId: string; statementLineId: string | null }>(
        `SELECT id, journal_line_id AS "journalLineId", statement_line_id AS "statementLineId"
           FROM bank_reconciliation_items
          WHERE id = $1 AND reconciliation_id = $2 AND company_id = $3`,
        [itemId, rec.id, companyId],
        client,
      );
      const row = item.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The reconciliation item was not found.', {
          layer: 'repository/SQL',
        });
      }
      await query(
        `DELETE FROM bank_reconciliation_items WHERE id = $1 AND company_id = $2`,
        [itemId, companyId],
        client,
      );
      if (row.statementLineId) {
        await query(
          `UPDATE bank_statement_lines
              SET status = 'unmatched', matched_journal_line_id = NULL
            WHERE id = $1 AND company_id = $2 AND matched_journal_line_id = $3`,
          [row.statementLineId, companyId, row.journalLineId],
          client,
        );
      }
      return summarize(client, companyId, rec);
    },
  );
}

async function findOtherIncomeAccount(
  executor: Queryable,
  companyId: string,
): Promise<string | null> {
  const result = await query<{ id: string }>(
    `SELECT id FROM accounts
      WHERE company_id = $1 AND type = 'income' AND name = 'Other Income'
      ORDER BY code LIMIT 1`,
    [companyId],
    executor,
  );
  return result.rows[0]?.id ?? null;
}

export async function createAdjustment(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RecSummary> {
  const statementLineId = requireUuid(body.statementLineId ?? body.statement_line_id, 'statementLineId');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const rec = await getRecRow(companyId, id, client, true);
      if (rec.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'A completed reconciliation cannot be edited.', {
          layer: 'service',
        });
      }
      await assertLineEligible(client, companyId, rec, statementLineId);
      const line = await query<{ id: string; txnDate: string; amount: string; description: string | null; reference: string | null }>(
        `SELECT id, txn_date::text AS "txnDate", amount::text AS amount,
                description, reference
           FROM bank_statement_lines WHERE id = $1 AND company_id = $2`,
        [statementLineId, companyId],
        client,
      );
      const sl = line.rows[0]!;
      const amount = new Decimal(sl.amount).abs();
      const moneyOut = new Decimal(sl.amount).isNegative();
      const bank = await getBankAccount(companyId, rec.bankAccountId, client);

      let accountId = optionalUuid(body.accountId ?? body.account_id, 'accountId');
      if (!accountId) {
        if (moneyOut) {
          const sk = await query<{ id: string }>(
            `SELECT id FROM accounts WHERE company_id = $1 AND system_key = 'BANK_CHARGES'`,
            [companyId],
            client,
          );
          accountId = sk.rows[0]?.id ?? null;
        } else {
          accountId = await findOtherIncomeAccount(client, companyId);
        }
      }
      if (!accountId) {
        throw new AppError(
          'VALIDATION_ERROR',
          'accountId is required for this adjustment.',
          { layer: 'route/validation' },
        );
      }
      const account = await query<{ id: string; type: string; isActive: boolean }>(
        `SELECT id, type, is_active AS "isActive" FROM accounts
          WHERE id = $1 AND company_id = $2`,
        [accountId, companyId],
        client,
      );
      const acc = account.rows[0];
      if (!acc) {
        throw new AppError('NOT_FOUND', 'The adjustment account was not found.', {
          layer: 'repository/SQL',
        });
      }
      const expectedType = moneyOut ? 'expense' : 'income';
      if (acc.type !== expectedType || !acc.isActive) {
        throw new AppError(
          'VALIDATION_ERROR',
          `accountId must be an active ${expectedType} account for this adjustment.`,
          { layer: 'service' },
        );
      }
      const description =
        optionalText(body.description ?? body.memo, 'description', 500) ??
        sl.description ??
        sl.reference ??
        'Bank adjustment';
      const posted = await postJournal(client, {
        companyId,
        date: sl.txnDate,
        memo: `Bank adjustment ${description}`,
        sourceType: 'bank_adjustment',
        sourceId: statementLineId,
        userId: metadata.actorUserId,
        lines: moneyOut
          ? [
              { account: accountId, debit: amount.toFixed(2), description },
              { account: bank.accountId, credit: amount.toFixed(2), description },
            ]
          : [
              { account: bank.accountId, debit: amount.toFixed(2), description },
              { account: accountId, credit: amount.toFixed(2), description },
            ],
      });
      const bankLine = await query<{ id: string }>(
        `SELECT id FROM journal_lines
          WHERE entry_id = $1 AND account_id = $2 AND company_id = $3`,
        [posted.entryId, bank.accountId, companyId],
        client,
      );
      const journalLineId = bankLine.rows[0]?.id;
      if (!journalLineId) {
        throw new AppError('INTERNAL', 'The adjustment journal line was not found.', {
          layer: 'repository/SQL',
        });
      }
      await query(
        `INSERT INTO bank_reconciliation_items
           (reconciliation_id, company_id, journal_line_id, statement_line_id)
         VALUES ($1, $2, $3, $4)`,
        [rec.id, companyId, journalLineId, statementLineId],
        client,
      );
      await query(
        `UPDATE bank_statement_lines
            SET status = 'matched', matched_journal_line_id = $3
          WHERE id = $1 AND company_id = $2`,
        [statementLineId, companyId, journalLineId],
        client,
      );
      return summarize(client, companyId, rec);
    },
  );
}

export async function completeReconciliation(
  companyId: string,
  id: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<RecSummary> {
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const rec = await getRecRow(companyId, id, client, true);
      if (rec.status === 'completed') {
        throw new AppError('CONFLICT', 'The reconciliation is already completed.', {
          layer: 'service',
        });
      }
      const summary = await summarize(client, companyId, rec);
      const difference = new Decimal(summary.difference);
      if (!difference.isZero()) {
        throw new AppError('CONFLICT', 'The reconciliation difference must be exactly 0.00.', {
          details: { difference: difference.toFixed(2) },
          layer: 'service',
        });
      }
      await query(
        `UPDATE bank_reconciliations
            SET status = 'completed', completed_by = $3, completed_at = now(),
                book_balance = $4, difference = 0
          WHERE id = $1 AND company_id = $2`,
        [rec.id, companyId, metadata.actorUserId, summary.clearedBalance],
        client,
      );
      const updated = await getRecRow(companyId, id, client);
      return summarize(client, companyId, updated);
    },
  );
}

export interface ReconciliationItemView {
  id: string;
  journalLineId: string;
  statementLineId: string | null;
  entryNo: string;
  entryDate: string;
  entryDescription: string | null;
  debit: string;
  credit: string;
  statementDate: string | null;
  statementDescription: string | null;
  statementAmount: string | null;
}

export interface ReconciliationReport {
  reconciliation: RecSummary;
  reconciledItems: ReconciliationItemView[];
  outstandingLines: Array<{
    journalLineId: string;
    entryNo: string;
    entryDate: string;
    description: string | null;
    debit: string;
    credit: string;
    signedAmount: string;
  }>;
}

export async function reconciliationReport(
  companyId: string,
  id: string,
): Promise<ReconciliationReport> {
  const rec = await getRecRow(companyId, id);
  const bank = await getBankAccount(companyId, rec.bankAccountId);
  const summary = await summarize(pool, companyId, rec);

  const items = await query<ReconciliationItemView>(
    `SELECT i.id, i.journal_line_id AS "journalLineId",
            i.statement_line_id AS "statementLineId",
            e.entry_no AS "entryNo", jl.entry_date::text AS "entryDate",
            COALESCE(jl.description, e.memo) AS "entryDescription",
            jl.debit::text AS debit, jl.credit::text AS credit,
            sl.txn_date::text AS "statementDate", sl.description AS "statementDescription",
            sl.amount::text AS "statementAmount"
       FROM bank_reconciliation_items i
       JOIN journal_lines jl ON jl.id = i.journal_line_id
       JOIN journal_entries e ON e.id = jl.entry_id
       LEFT JOIN bank_statement_lines sl ON sl.id = i.statement_line_id
      WHERE i.company_id = $1 AND i.reconciliation_id = $2
      ORDER BY jl.entry_date, jl.id`,
    [companyId, rec.id],
  );

  const outstanding = await query<{
    journalLineId: string;
    entryNo: string;
    entryDate: string;
    description: string | null;
    debit: string;
    credit: string;
  }>(
    `SELECT jl.id AS "journalLineId", e.entry_no AS "entryNo",
            jl.entry_date::text AS "entryDate",
            COALESCE(jl.description, e.memo) AS description,
            jl.debit::text AS debit, jl.credit::text AS credit
       FROM journal_lines jl
       JOIN journal_entries e ON e.id = jl.entry_id
      WHERE jl.company_id = $1 AND jl.account_id = $2
        AND e.status = 'posted' AND jl.entry_date <= $3::date
        AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_items i WHERE i.journal_line_id = jl.id)
      ORDER BY jl.entry_date, jl.id`,
    [companyId, bank.accountId, rec.asOfDate],
  );
  return {
    reconciliation: summary,
    reconciledItems: items.rows,
    outstandingLines: outstanding.rows.map((row) => ({
      ...row,
      signedAmount: new Decimal(row.debit).minus(row.credit).toFixed(2),
    })),
  };
}
