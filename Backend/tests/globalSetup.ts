import { env } from '../src/config/env.js';
import { runMigrations } from '../scripts/migrate.js';

export default async function globalSetup(): Promise<void> {
  if (!env.testDatabaseUrl) {
    console.warn('TEST_DATABASE_URL is not set; database integration tests will be skipped.');
    return;
  }
  await runMigrations(env.testDatabaseUrl);
}
