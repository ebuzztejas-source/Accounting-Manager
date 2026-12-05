import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { env } from '../src/config/env.js';
import { logger } from '../src/logger.js';

const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const lockName = 'accounting-manager-schema-migrations';
const { Pool } = pg;

export function stripOuterTransaction(sql: string): string {
  const lines = sql.split(/\r?\n/);
  let firstStatement = 0;
  while (firstStatement < lines.length) {
    const line = lines[firstStatement]?.trim() ?? '';
    if (line && !line.startsWith('--')) break;
    firstStatement += 1;
  }
  if ((lines[firstStatement]?.trim() ?? '').toUpperCase() === 'BEGIN;') {
    lines[firstStatement] = '';
  }

  let lastStatement = lines.length - 1;
  while (lastStatement >= 0) {
    const line = lines[lastStatement]?.trim() ?? '';
    if (line && !line.startsWith('--')) break;
    lastStatement -= 1;
  }
  if ((lines[lastStatement]?.trim() ?? '').toUpperCase() === 'COMMIT;') {
    lines[lastStatement] = '';
  }
  return lines.join('\n');
}

export async function runMigrations(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [lockName]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const filenames = (await readdir(migrationDirectory))
      .filter((name) => /^\d+_[a-zA-Z0-9_-]+\.sql$/.test(name))
      .sort((left, right) => left.localeCompare(right));

    for (const filename of filenames) {
      const applied = await client.query<{ filename: string }>(
        'SELECT filename FROM schema_migrations WHERE filename = $1',
        [filename],
      );
      if (applied.rowCount) continue;

      const sql = await readFile(resolve(migrationDirectory, filename), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(stripOuterTransaction(sql));
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        logger.info({ migration: filename }, 'migration applied');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${filename} failed.`, { cause: error });
      }
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockName]);
    } finally {
      client.release();
      await pool.end();
    }
  }
}

async function main(): Promise<void> {
  const testMode = process.argv.includes('--test');
  const connectionString = testMode ? env.testDatabaseUrl : env.databaseUrl;
  if (!connectionString) {
    throw new Error(`${testMode ? 'TEST_DATABASE_URL' : 'DATABASE_URL'} must be configured`);
  }
  await runMigrations(connectionString);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    logger.error({ err: error }, 'migration run failed');
    process.exitCode = 1;
  });
}
