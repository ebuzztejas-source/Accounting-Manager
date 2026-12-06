/**
 * explain.ts — B13: EXPLAIN (ANALYZE, BUFFERS) for the main SQL of the
 * slowest endpoints, written to logs/explain-<endpoint>.txt.
 *
 * Usage: npx tsx scripts/explain.ts [company-name]
 * Env:   TEST_DATABASE_URL or DATABASE_URL
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { env } from '../src/config/env.js';
import { buildSearchSql } from '../src/modules/search/search.service.js';

const connectionString = env.testDatabaseUrl ?? env.databaseUrl;
if (!connectionString) {
  console.error('TEST_DATABASE_URL or DATABASE_URL is required.');
  process.exit(1);
}
const COMPANY_NAME = process.argv[2] ?? 'PERF LOAD CO';
const pool = new Pool({ connectionString, max: 1 });

// Replace $n placeholders with literals (positional, no $n inside strings).
function bind(sql: string, values: Record<number, string>): string {
  return sql.replace(/\$(\d+)/g, (_, n) => values[Number(n)] ?? `$${n}`);
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    const company = await client.query<{ id: string }>(
      'SELECT id FROM companies WHERE name = $1 ORDER BY created_at LIMIT 1',
      [COMPANY_NAME],
    );
    const companyId = company.rows[0]?.id;
    if (!companyId) throw new Error(`company '${COMPANY_NAME}' not found — run scripts/seed-load.ts first`);
    const ar = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 AND system_key = 'AR' LIMIT 1`,
      [companyId],
    );
    const arId = ar.rows[0]!.id;

    const targets: Array<{ name: string; sql: string }> = [
      {
        name: 'invoices-list',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT i.id, i.number, i.issue_date, i.total, c.name
             FROM invoices i JOIN contacts c ON c.id = i.contact_id
            WHERE i.company_id = $1
            ORDER BY i.issue_date DESC, i.id DESC
            LIMIT 26`,
          { 1: q(companyId) },
        ),
      },
      {
        name: 'bills-list',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT b.id, b.number, b.bill_date, b.total, c.name
             FROM bills b JOIN contacts c ON c.id = b.contact_id
            WHERE b.company_id = $1
            ORDER BY b.bill_date DESC, b.id DESC
            LIMIT 26`,
          { 1: q(companyId) },
        ),
      },
      {
        name: 'payments-list',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT p.id, p.number, p.payment_date, p.amount, c.name, a.name AS account
             FROM payments p
             JOIN contacts c ON c.id = p.contact_id
             JOIN accounts a ON a.id = p.account_id
            WHERE p.company_id = $1 AND p.direction = $2
            ORDER BY p.payment_date DESC, p.created_at DESC, p.id DESC
            LIMIT 500`,
          { 1: q(companyId), 2: q('received') },
        ),
      },
      {
        name: 'receipts-search',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT i.id, i.number, i.issue_date, i.total
             FROM invoices i
            WHERE i.company_id = $1 AND i.number ILIKE $2
           UNION ALL
           SELECT b.id, b.number, b.bill_date, b.total
             FROM bills b
            WHERE b.company_id = $1 AND (b.number ILIKE $2 OR b.supplier_bill_no ILIKE $2)
           UNION ALL
           SELECT e.id, e.number, e.expense_date, e.total
             FROM expenses e
            WHERE e.company_id = $1 AND (e.number ILIKE $2 OR e.payee_name ILIKE $2)
           ORDER BY 3 DESC
           LIMIT 100`,
          { 1: q(companyId), 2: q('%INV%') },
        ),
      },
      {
        name: 'global-search',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS) ${buildSearchSql(true)}`,
          { 1: q(companyId), 2: q('INV-LOAD'), 3: '5' },
        ),
      },
      {
        name: 'ledger-account',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT l.id, l.entry_date, l.description, l.debit, l.credit
             FROM journal_lines l
             JOIN journal_entries e ON e.id = l.entry_id
            WHERE l.company_id = $1 AND l.account_id = $2
              AND ($3::date IS NULL OR l.entry_date >= $3::date)
              AND ($4::date IS NULL OR l.entry_date <= $4::date)
            ORDER BY l.entry_date, l.id
            LIMIT 51`,
          { 1: q(companyId), 2: q(arId), 3: 'NULL', 4: 'NULL' },
        ),
      },
      {
        name: 'trial-balance',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM fn_trial_balance($1, $2::date, NULL::uuid)`,
          { 1: q(companyId), 2: q('2025-12-31') },
        ),
      },
      {
        name: 'profit-loss',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT * FROM fn_period_activity($1, $2::date, $3::date, NULL::uuid, NULL::uuid)`,
          { 1: q(companyId), 2: q('2025-01-01'), 3: q('2025-12-31') },
        ),
      },
      {
        name: 'dashboard',
        sql: bind(
          `EXPLAIN (ANALYZE, BUFFERS)
           SELECT date_trunc('month', d.entry_date)::date::text AS month,
                  COALESCE(SUM(CASE WHEN a.type = 'income' THEN d.credit - d.debit ELSE 0 END),0) AS sales,
                  COALESCE(SUM(CASE WHEN a.type = 'expense' THEN d.debit - d.credit ELSE 0 END),0) AS expenses
             FROM ledger_daily d
             JOIN accounts a ON a.id = d.account_id
            WHERE d.company_id = $1 AND a.type IN ('income','expense')
              AND d.entry_date >= (date_trunc('month', CURRENT_DATE) - interval '11 months')::date
            GROUP BY 1`,
          { 1: q(companyId) },
        ),
      },
    ];

    const dir = resolve(process.cwd(), 'logs');
    mkdirSync(dir, { recursive: true });
    for (const t of targets) {
      try {
        const result = await client.query(t.sql);
        const text = result.rows.map((r) => (r as Record<string, unknown>)['QUERY PLAN'] ?? JSON.stringify(r)).join('\n');
        writeFileSync(resolve(dir, `explain-${t.name}.txt`), `${t.sql}\n\n${text}\n`);
        console.log(`explain-${t.name}.txt written`);
      } catch (error) {
        console.log(`explain-${t.name} FAILED: ${(error as Error).message}`);
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
