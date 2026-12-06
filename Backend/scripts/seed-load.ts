/**
 * seed-load.ts — B13 performance dataset generator.
 *
 * Generates ONE company with ~20k invoices, ~20k bills, 10k expenses,
 * 5k payments, 300 employees and ~200k journal lines using bulk
 * INSERT ... SELECT generate_series statements.
 *
 * Usage:  npx tsx scripts/seed-load.ts [--company <uuid>] [--scale <n>]
 * Env:    TEST_DATABASE_URL or DATABASE_URL
 * Re-running is idempotent-ish: it wipes prior 'PERF LOAD CO' / load-marker
 * rows for the target company first.
 */
import { Pool } from 'pg';
import { env } from '../src/config/env.js';

const connectionString = env.testDatabaseUrl ?? env.databaseUrl;
if (!connectionString) {
  console.error('TEST_DATABASE_URL or DATABASE_URL is required.');
  process.exit(1);
}

const args = process.argv.slice(2);
const argValue = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const SCALE = Number(argValue('--scale') ?? '1');
const N_INVOICES = Math.round(20_000 * SCALE);
const N_BILLS = Math.round(20_000 * SCALE);
const N_EXPENSES = Math.round(10_000 * SCALE);
const N_PAYMENTS = Math.round(5_000 * SCALE);
const N_EMPLOYEES = Math.round(300 * SCALE);
const N_MANUAL_JE = Math.round(13_334 * SCALE); // brings journal lines to ~200k
const N_CONTACTS = 100;

const COMPANY_NAME = 'PERF LOAD CO';
const pool = new Pool({ connectionString, max: 2 });

async function time<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const result = await fn();
  console.log(`${label}: ${(performance.now() - started).toFixed(0)}ms`);
  return result;
}

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    // ---- company -------------------------------------------------------
    const existing = await client.query<{ id: string }>(
      'SELECT id FROM companies WHERE name = $1 ORDER BY created_at LIMIT 1',
      [COMPANY_NAME],
    );
    let companyId = existing.rows[0]?.id;
    if (!companyId) {
      const created = await client.query<{ id: string }>(
        'INSERT INTO companies (name) VALUES ($1) RETURNING id',
        [COMPANY_NAME],
      );
      companyId = created.rows[0]?.id;
    }
    if (!companyId) throw new Error('could not create/find perf company');
    console.log(`company_id=${companyId}`);

    // wipe prior load data (marker-based: our numbers/entry_nos are prefixed)
    await time('cleanup', async () => {
      await client.query('BEGIN');
      await client.query(
        `DELETE FROM journal_lines WHERE company_id = $1 AND entry_id IN
           (SELECT id FROM journal_entries WHERE company_id = $1 AND entry_no LIKE 'JE-LOAD-%')`,
        [companyId],
      );
      await client.query(
        `DELETE FROM journal_entries WHERE company_id = $1 AND entry_no LIKE 'JE-LOAD-%'`,
        [companyId],
      );
      // child tables first via explicit deletes
      await client.query(
        `DELETE FROM invoice_items WHERE company_id = $1 AND invoice_id IN
           (SELECT id FROM invoices WHERE company_id = $1 AND number LIKE 'INV-LOAD-%')`,
        [companyId],
      );
      await client.query(
        `DELETE FROM invoices WHERE company_id = $1 AND number LIKE 'INV-LOAD-%'`,
        [companyId],
      );
      await client.query(
        `DELETE FROM bill_items WHERE company_id = $1 AND bill_id IN
           (SELECT id FROM bills WHERE company_id = $1 AND number LIKE 'BILL-LOAD-%')`,
        [companyId],
      );
      await client.query(
        `DELETE FROM bills WHERE company_id = $1 AND number LIKE 'BILL-LOAD-%'`,
        [companyId],
      );
      await client.query(
        `DELETE FROM expenses WHERE company_id = $1 AND number LIKE 'EXP-LOAD-%'`,
        [companyId],
      );
      await client.query(
        `DELETE FROM payment_allocations WHERE company_id = $1 AND payment_id IN
           (SELECT id FROM payments WHERE company_id = $1 AND number LIKE 'PAY-LOAD-%')`,
        [companyId],
      );
      await client.query(
        `DELETE FROM payments WHERE company_id = $1 AND number LIKE 'PAY-LOAD-%'`,
        [companyId],
      );
      await client.query(
        `DELETE FROM employees WHERE company_id = $1 AND employee_no LIKE 'EMP-LOAD-%'`,
        [companyId],
      );
      await client.query(
        `DELETE FROM contacts WHERE company_id = $1 AND name LIKE 'Load Client %'`,
        [companyId],
      );
      await client.query('COMMIT');
    });

    // ---- contacts --------------------------------------------------------
    await time('contacts', async () => {
      await client.query(
        `INSERT INTO contacts (id, company_id, type, name, tin, phone)
         SELECT md5('load-contact-' || g)::uuid, $1, 'client',
                'Load Client ' || lpad(g::text, 4, '0'),
                'TIN-LOAD-' || lpad(g::text, 4, '0'),
                '07' || lpad((10000000 + g)::text, 8, '0')
           FROM generate_series(1, $2) g
         ON CONFLICT (id) DO NOTHING`,
        [companyId, N_CONTACTS],
      );
    });

    // ---- accounts ---------------------------------------------------------
    const accounts = await client.query<{ system_key: string | null; code: string; id: string }>(
      `SELECT system_key, code, id FROM accounts WHERE company_id = $1`,
      [companyId],
    );
    const byKey = new Map(accounts.rows.map((r) => [r.system_key ?? r.code, r.id]));
    const AR = byKey.get('AR');
    const AP = byKey.get('AP');
    const SALES = byKey.get('SALES');
    const VAT_OUT = byKey.get('VAT_OUTPUT');
    const VAT_IN = byKey.get('VAT_INPUT');
    const CASH = byKey.get('CASH') ?? accounts.rows.find((r) => r.code === '1010')?.id;
    const EXP_ACCT = accounts.rows.find((r) => r.system_key === 'MATERIALS')?.id;
    for (const [k, v] of Object.entries({ AR, AP, SALES, VAT_OUT, VAT_IN, CASH, EXP_ACCT })) {
      if (!v) throw new Error(`missing account ${k}`);
    }

    // ---- invoices ---------------------------------------------------------
    await time('invoices', async () => {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO invoices (id, company_id, number, contact_id, issue_date, due_date,
                               status, subtotal, tax_total, total, amount_paid)
         SELECT md5('load-inv-' || g)::uuid, $1,
                'INV-LOAD-' || lpad(g::text, 6, '0'),
                md5('load-contact-' || (1 + (g % $3)))::uuid,
                '2025-01-01'::date + ((g * 7) % 365),
                '2025-01-31'::date + ((g * 7) % 365),
                'posted', 100000, 18000, 118000, 0
           FROM generate_series(1, $2) g`,
        [companyId, N_INVOICES, N_CONTACTS],
      );
      await client.query(
        `INSERT INTO invoice_items (id, invoice_id, company_id, line_no, description,
                                    quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total)
         SELECT md5('load-invitm-' || g)::uuid, md5('load-inv-' || g)::uuid, $1, 1,
                'Load item ' || g, 1, 100000, 18, 100000, 18000, 118000
           FROM generate_series(1, $2) g`,
        [companyId, N_INVOICES],
      );
      await client.query('COMMIT');
    });

    // ---- bills ------------------------------------------------------------
    await time('bills', async () => {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO bills (id, company_id, number, supplier_bill_no, contact_id, bill_date, due_date,
                            status, subtotal, tax_total, total, amount_paid)
         SELECT md5('load-bill-' || g)::uuid, $1,
                'BILL-LOAD-' || lpad(g::text, 6, '0'),
                'SUP-LOAD-' || lpad(g::text, 6, '0'),
                md5('load-contact-' || (1 + (g % $3)))::uuid,
                '2025-01-01'::date + ((g * 5) % 365),
                '2025-02-01'::date + ((g * 5) % 365),
                'posted', 80000, 14400, 94400, 0
           FROM generate_series(1, $2) g`,
        [companyId, N_BILLS, N_CONTACTS],
      );
      await client.query(
        `INSERT INTO bill_items (id, bill_id, company_id, line_no, description,
                                 quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total)
         SELECT md5('load-billm-' || g)::uuid, md5('load-bill-' || g)::uuid, $1, 1,
                'Load bill item ' || g, 1, 80000, 18, 80000, 14400, 94400
           FROM generate_series(1, $2) g`,
        [companyId, N_BILLS],
      );
      await client.query('COMMIT');
    });

    // ---- expenses -----------------------------------------------------------
    await time('expenses', async () => {
      await client.query(
        `INSERT INTO expenses (id, company_id, number, expense_date, payee_name,
                               expense_account_id, paid_from_account_id,
                               amount, tax_amount, total, status)
         SELECT md5('load-exp-' || g)::uuid, $1,
                'EXP-LOAD-' || lpad(g::text, 6, '0'),
                '2025-01-01'::date + ((g * 3) % 365),
                'Load Payee ' || (g % 500),
                $2, $3, 50000, 0, 50000, 'posted'
           FROM generate_series(1, $4) g`,
        [companyId, EXP_ACCT, CASH, N_EXPENSES],
      );
    });

    // ---- payments -----------------------------------------------------------
    await time('payments', async () => {
      await client.query(
        `INSERT INTO payments (id, company_id, number, direction, contact_id, account_id,
                               payment_date, amount, method, status)
         SELECT md5('load-pay-' || g)::uuid, $1,
                'PAY-LOAD-' || lpad(g::text, 6, '0'), 'received',
                md5('load-contact-' || (1 + (g % $3)))::uuid,
                $4,
                '2025-01-01'::date + ((g * 2) % 365),
                25000, 'bank', 'posted'
           FROM generate_series(1, $2) g`,
        [companyId, N_PAYMENTS, N_CONTACTS, CASH],
      );
    });

    // ---- employees ----------------------------------------------------------
    await time('employees', async () => {
      await client.query(
        `INSERT INTO employees (id, company_id, employee_no, full_name, basic_salary, hire_date)
         SELECT md5('load-emp-' || g)::uuid, $1,
                'EMP-LOAD-' || lpad(g::text, 4, '0'),
                'Load Employee ' || lpad(g::text, 4, '0'),
                500000, '2024-01-01'
           FROM generate_series(1, $2) g`,
        [companyId, N_EMPLOYEES],
      );
    });

    // ---- journal entries + lines ---------------------------------------------
    // entry id = md5('je-<tag>-<g>') so lines can reference without a mapping table.
    const je = async (
      tag: string,
      n: number,
      sourceType: string,
      lines: string,
      lineParams: unknown[],
    ): Promise<void> => {
      await time(`journal ${tag}`, async () => {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO journal_entries (id, company_id, entry_no, entry_date, memo, source_type)
           SELECT md5($3::text || '-' || g)::uuid, $1,
                  'JE-LOAD-' || $3::text || '-' || lpad(g::text, 8, '0'),
                  '2025-01-01'::date + ((g * 7) % 365), 'load seed', $4::text
             FROM generate_series(1, $2::int) g`,
          [companyId, n, tag, sourceType],
        );
        await client.query(lines, lineParams);
        await client.query('COMMIT');
      });
    };

    // invoice: DR AR total / CR SALES net / CR VAT_OUTPUT tax   (3 lines)
    await je('inv', N_INVOICES, 'invoice', `
      INSERT INTO journal_lines (entry_id, account_id, description, debit, credit)
      SELECT md5('inv-' || g)::uuid, acct, 'load ' || g, dr, cr
        FROM generate_series(1, $1::int) g
        CROSS JOIN LATERAL (VALUES
          (1, $2::uuid, 118000::numeric, 0::numeric),
          (2, $3::uuid, 0::numeric, 100000::numeric),
          (3, $4::uuid, 0::numeric, 18000::numeric)
        ) AS v(line_no, acct, dr, cr)`, [N_INVOICES, AR, SALES, VAT_OUT]);

    // bill: DR expense / DR VAT_INPUT / CR AP  (3 lines)
    await je('bill', N_BILLS, 'bill', `
      INSERT INTO journal_lines (entry_id, account_id, description, debit, credit)
      SELECT md5('bill-' || g)::uuid, acct, 'load ' || g, dr, cr
        FROM generate_series(1, $1::int) g
        CROSS JOIN LATERAL (VALUES
          (1, $2::uuid, 80000::numeric, 0::numeric),
          (2, $3::uuid, 14400::numeric, 0::numeric),
          (4, $4::uuid, 0::numeric, 94400::numeric)
        ) AS v(line_no, acct, dr, cr)`, [N_BILLS, EXP_ACCT, VAT_IN, AP]);

    // expense: DR expense acct / CR CASH  (2 lines)
    await je('exp', N_EXPENSES, 'expense', `
      INSERT INTO journal_lines (entry_id, account_id, description, debit, credit)
      SELECT md5('exp-' || g)::uuid, acct, 'load ' || g, dr, cr
        FROM generate_series(1, $1::int) g
        CROSS JOIN LATERAL (VALUES
          (1, $2::uuid, 50000::numeric, 0::numeric),
          (2, $3::uuid, 0::numeric, 50000::numeric)
        ) AS v(line_no, acct, dr, cr)`, [N_EXPENSES, EXP_ACCT, CASH]);

    // payment received: DR CASH / CR AR  (2 lines)
    await je('pay', N_PAYMENTS, 'payment', `
      INSERT INTO journal_lines (entry_id, account_id, description, debit, credit)
      SELECT md5('pay-' || g)::uuid, acct, 'load ' || g, dr, cr
        FROM generate_series(1, $1::int) g
        CROSS JOIN LATERAL (VALUES
          (1, $2::uuid, 25000::numeric, 0::numeric),
          (2, $3::uuid, 0::numeric, 25000::numeric)
        ) AS v(line_no, acct, dr, cr)`, [N_PAYMENTS, CASH, AR]);

    // manual filler to reach ~200k journal lines: DR expense / CR cash / CR AP (3 lines)
    await je('man', N_MANUAL_JE, 'manual', `
      INSERT INTO journal_lines (entry_id, account_id, description, debit, credit)
      SELECT md5('man-' || g)::uuid, acct, 'load ' || g, dr, cr
        FROM generate_series(1, $1::int) g
        CROSS JOIN LATERAL (VALUES
          (1, $2::uuid, 30000::numeric, 0::numeric),
          (2, $3::uuid, 0::numeric, 20000::numeric),
          (3, $4::uuid, 0::numeric, 10000::numeric)
        ) AS v(line_no, acct, dr, cr)`, [N_MANUAL_JE, EXP_ACCT, CASH, AP]);

    const counts = await client.query<{
      invoices: string; bills: string; expenses: string; payments: string;
      employees: string; journal_lines: string; journal_entries: string;
    }>(
      `SELECT
        (SELECT count(*) FROM invoices WHERE company_id=$1) AS invoices,
        (SELECT count(*) FROM bills WHERE company_id=$1) AS bills,
        (SELECT count(*) FROM expenses WHERE company_id=$1) AS expenses,
        (SELECT count(*) FROM payments WHERE company_id=$1) AS payments,
        (SELECT count(*) FROM employees WHERE company_id=$1) AS employees,
        (SELECT count(*) FROM journal_lines WHERE company_id=$1) AS journal_lines,
        (SELECT count(*) FROM journal_entries WHERE company_id=$1) AS journal_entries`,
      [companyId],
    );
    console.log('COUNTS', counts.rows[0]);
    console.log('SEED_DONE');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
