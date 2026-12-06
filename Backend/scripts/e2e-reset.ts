/**
 * e2e-reset.ts — reset the TEST database and seed E2E fixtures.
 *
 * Truncates every business table (keeps schema_migrations), then seeds:
 *   - 1 company  "E2E Test Co"
 *   - users: owner@e2e.test, accountant@e2e.test, dataentry@e2e.test,
 *            hr@e2e.test, viewer@e2e.test  (password: E2E_PASSWORD env or 'E2eTest#2024')
 *
 * Usage:  TEST_DATABASE_URL=... npx tsx scripts/e2e-reset.ts
 * Env:    NODE_ENV=test makes src/db.ts disable transaction_read_only per session.
 */
import { Client } from 'pg';
import { hashPassword } from '../src/modules/auth/password.js';
import { env } from '../src/config/env.js';

const url = env.testDatabaseUrl ?? env.databaseUrl;
if (!url) {
  console.error('TEST_DATABASE_URL (or DATABASE_URL) is required.');
  process.exit(1);
}

// SAFETY: this script TRUNCATEs every business table. It exists for E2E runs
// against a disposable test database. Refuse to run unless explicitly confirmed
// — the dev and test databases may be the same real database.
if (!process.argv.includes('--confirm-reset')) {
  console.error(
    'Refusing to run: this truncates ALL business data.\n' +
      'Only use against a disposable test DB. To proceed anyway: npx tsx scripts/e2e-reset.ts --confirm-reset',
  );
  process.exit(1);
}

export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'E2eTest#2024';
export const E2E_USERS = {
  owner: 'owner@e2e.test',
  accountant: 'accountant@e2e.test',
  dataEntry: 'dataentry@e2e.test',
  hrPayroll: 'hr@e2e.test',
  viewer: 'viewer@e2e.test',
} as const;

const TABLES = [
  'accounts', 'attachment_uploads', 'attachments', 'audit_logs', 'backup_runs',
  'bank_accounts', 'bank_reconciliation_items', 'bank_reconciliations',
  'bank_statement_lines', 'bank_statements', 'bank_transfers',
  'bill_items', 'bills', 'cash_vouchers', 'companies', 'company_users',
  'contacts', 'document_sequences', 'employee_pay_items', 'employees',
  'expenses', 'idempotency_keys', 'invoice_items', 'invoices', 'jobs',
  'journal_entries', 'journal_lines', 'ledger_daily', 'payment_allocations',
  'payments', 'payroll_advance_recoveries', 'payroll_items', 'payroll_runs',
  'projects', 'quotation_items', 'quotations', 'refresh_tokens',
  'salary_advances', 'settings', 'sites', 'tax_rates',
  'users',
];

const client = new Client({ connectionString: url, connectionTimeoutMillis: 15000 });

async function main(): Promise<void> {
  await client.connect();
  await client.query('SET default_transaction_read_only = off');

  console.log('Truncating business tables…');
  await client.query(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);

  console.log('Seeding company + users…');
  const company = await client.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country, base_currency)
     VALUES ('E2E Test Co', 'E2E Test Co Ltd', 'Tanzania', 'TZS') RETURNING id`,
  );
  const companyId = company.rows[0]!.id;

  const passwordHash = await hashPassword(E2E_PASSWORD);
  const seeds: Array<[keyof typeof E2E_USERS, string]> = [
    ['owner', 'owner'],
    ['accountant', 'accountant'],
    ['dataEntry', 'data_entry'],
    ['hrPayroll', 'hr_payroll'],
    ['viewer', 'viewer'],
  ];
  for (const [key, role] of seeds) {
    const email = E2E_USERS[key];
    const user = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, is_active)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [email, passwordHash, `E2E ${role}`],
    );
    await client.query(
      `INSERT INTO company_users (company_id, user_id, role, is_active)
       VALUES ($1, $2, $3, true)`,
      [companyId, user.rows[0]!.id, role],
    );
    console.log(`  ${email} -> ${role}`);
  }

  // settings row so numbering/settings endpoints don't 404 (defaults apply).
  await client.query(`INSERT INTO settings (company_id) VALUES ($1)`, [companyId]);

  // statutory_rates has company_id NULL defaults seeded by migration 001, but
  // TRUNCATE ... CASCADE wipes it (FK to companies). Re-seed the defaults.
  await client.query(
    `INSERT INTO statutory_rates (company_id, code, effective_from, config) VALUES
     (NULL,'PAYE','2022-07-01','{"bands":[
       {"over":0,"rate":0,"base":0},{"over":270000,"rate":0.08,"base":0},
       {"over":520000,"rate":0.20,"base":20000},{"over":760000,"rate":0.25,"base":68000},
       {"over":1000000,"rate":0.30,"base":128000}]}'),
     (NULL,'NSSF','2022-07-01','{"employee_rate":0.10,"employer_rate":0.10}'),
     (NULL,'SDL','2022-07-01','{"rate":0.035}'),
     (NULL,'WCF','2022-07-01','{"rate":0.005}')`,
  );

  console.log(`Done. company_id=${companyId}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => client.end());
