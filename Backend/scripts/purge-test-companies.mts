/**
 * One-off purge: delete every company EXCEPT the keep-list below, plus all
 * rows belonging to those companies, orphaned user accounts, and their
 * stored files (R2/local storage driver).
 *
 * Usage: npx tsx scripts/purge-test-companies.mts [--dry-run]
 */
import { pool, query } from '../src/db.js';
import { getStorage } from '../src/lib/storage.js';
import { closePool } from '../src/db.js';

const KEEP_NAMES = [
  'jassie and company ltd',
  'karsun developers limited',
  'kilima mining ltd',
  'testing company',
];

const dryRun = process.argv.includes('--dry-run');

const companies = await query<{ id: string; name: string }>(
  `SELECT id, name FROM companies ORDER BY name`,
);
const keep = companies.rows.filter((c) => KEEP_NAMES.includes(c.name.trim().toLowerCase()));
if (keep.length !== KEEP_NAMES.length) {
  console.error(
    `Expected ${KEEP_NAMES.length} keep companies, matched ${keep.length}:`,
    keep.map((c) => c.name),
  );
  process.exit(1);
}
const keepIds = keep.map((c) => c.id);
const remove = companies.rows.filter((c) => !keepIds.includes(c.id));
const removeIds = remove.map((c) => c.id);

console.log(`Keeping ${keep.length} companies:`);
for (const c of keep) console.log(`  - ${c.name}`);
console.log(`Removing ${removeIds.length} companies`);
if (dryRun) {
  for (const c of remove) console.log(`  x ${c.name}`);
}

// ---- storage keys to purge (collected before row deletion) ----
const keyQueries: Array<[string, string]> = [
  ['attachments', 'storage_key'],
  ['attachment_uploads', 'storage_key'],
  ['bank_statements', 'source_file_key'],
  ['jobs', 'result_key'],
  ['backup_runs', 'file_key'],
];
const storageKeys: string[] = [];
for (const [table, col] of keyQueries) {
  try {
    const r = await query<{ k: string }>(
      `SELECT ${col} AS k FROM ${table} WHERE company_id = ANY($1::uuid[]) AND ${col} IS NOT NULL`,
      [removeIds],
    );
    storageKeys.push(...r.rows.map((x) => x.k));
  } catch {
    // column may not exist on this table — skip
  }
}
console.log(`Storage objects to delete: ${storageKeys.length}`);

// ---- users that will lose their last company ----
const orphanCandidates = await query<{ user_id: string }>(
  `SELECT DISTINCT user_id FROM company_users WHERE company_id = ANY($1::uuid[])`,
  [removeIds],
);
const candidateIds = orphanCandidates.rows.map((r) => r.user_id);
console.log(`Candidate orphan users: ${candidateIds.length}`);

// ---- FK-ordered table list (children before parents) ----
const fks = await query<{ child: string; parent: string }>(
  `SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
     FROM pg_constraint
    WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
);
const norm = (n: string) => n.replace(/^"?public"?\./, '').replace(/"/g, '');
const edges = new Map<string, Set<string>>(); // child -> parents
for (const fk of fks.rows) {
  const child = norm(fk.child);
  const parent = norm(fk.parent);
  if (child === parent) continue;
  if (!edges.has(child)) edges.set(child, new Set());
  edges.get(child)!.add(parent);
}

const companyTables = await query<{ table_name: string }>(
  `SELECT c.table_name
     FROM information_schema.columns c
     JOIN information_schema.tables t
       ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'company_id'
      AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name`,
);
const tableSet = new Set(companyTables.rows.map((r) => r.table_name));

// post-order DFS: visit parents first in recursion => children emitted first
const ordered: string[] = [];
const state = new Map<string, 'visiting' | 'done'>();
const visit = (t: string) => {
  if (state.get(t) === 'done' || !tableSet.has(t)) return;
  if (state.get(t) === 'visiting') return; // cycle safety
  state.set(t, 'visiting');
  for (const p of edges.get(t) ?? []) visit(p);
  state.set(t, 'done');
  ordered.push(t);
};
for (const t of tableSet) visit(t);
// Post-order yields parents first; reverse so children are deleted before parents.
ordered.reverse();
// 'companies' itself has no company_id column — delete it explicitly last.
console.log(`Delete order (${ordered.length} tables): ${ordered.join(' -> ')}`);

if (dryRun) {
  console.log('Dry run — nothing deleted.');
  await closePool();
  process.exit(0);
}

// ---- phase 1: delete all company-scoped rows + companies, one transaction ----
const client = await pool.connect();
const counts: Record<string, number> = {};
try {
  await client.query('BEGIN');
  // invoices <-> quotations is a FK cycle (quotation_id / converted_invoice_id);
  // break it for removed companies before the ordered deletes.
  await client.query(`UPDATE invoices SET quotation_id = NULL WHERE company_id = ANY($1::uuid[])`, [removeIds]);
  await client.query(`UPDATE quotations SET converted_invoice_id = NULL WHERE company_id = ANY($1::uuid[])`, [removeIds]);
  // Ledger immutability triggers block DELETE; suspend them for this purge only.
  await client.query(`ALTER TABLE journal_lines DISABLE TRIGGER journal_lines_immutable`);
  await client.query(`ALTER TABLE journal_entries DISABLE TRIGGER journal_entries_immutable`);
  for (const t of ordered) {
    const r = await client.query(
      `DELETE FROM "${t}" WHERE company_id = ANY($1::uuid[])`,
      [removeIds],
    );
    counts[t] = r.rowCount ?? 0;
    if (counts[t] > 0) console.log(`  ${t}: ${counts[t]} rows`);
  }
  const comp = await client.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [removeIds]);
  counts.companies = comp.rowCount ?? 0;
  console.log(`  companies: ${counts.companies} rows`);
  await client.query(`ALTER TABLE journal_lines ENABLE TRIGGER journal_lines_immutable`);
  await client.query(`ALTER TABLE journal_entries ENABLE TRIGGER journal_entries_immutable`);
  await client.query('COMMIT');
  console.log('Company purge committed.');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Purge failed, rolled back:', err);
  client.release();
  await closePool();
  process.exit(1);
}
client.release();

// ---- phase 2: orphan users + their refresh tokens ----
let usersDeleted = 0;
if (candidateIds.length > 0) {
  const orphans = await query<{ id: string }>(
    `SELECT u.id FROM users u
      WHERE u.id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM company_users cu WHERE cu.user_id = u.id)`,
    [candidateIds],
  );
  const orphanIds = orphans.rows.map((r) => r.id);
  console.log(`Orphan users to delete: ${orphanIds.length}`);
  if (orphanIds.length > 0) {
    await query(`DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])`, [orphanIds]);
    try {
      const r = await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [orphanIds]);
      usersDeleted = r.rowCount ?? 0;
      console.log(`  users: ${usersDeleted} rows`);
    } catch (err) {
      console.warn(`User delete skipped (FK references remain): ${(err as Error).message}`);
    }
  }
}

// ---- phase 3: storage objects ----
const storage = getStorage();
let deletedFiles = 0;
let failedFiles = 0;
for (const key of [...new Set(storageKeys)]) {
  try {
    await storage.delete(key);
    deletedFiles += 1;
  } catch {
    failedFiles += 1;
  }
}
console.log(`Storage objects deleted: ${deletedFiles}, failed: ${failedFiles}`);

await closePool();
console.log('Done.');
process.exit(0);
