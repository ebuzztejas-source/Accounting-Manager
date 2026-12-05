import dotenv from 'dotenv';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(process.cwd(), '.env') });

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: positiveInteger(process.env.PORT, 4000),
  pgPoolMax: positiveInteger(process.env.PG_POOL_MAX, 10),
  databaseUrl: process.env.DATABASE_URL,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  supabaseUrl: process.env.SUPABASE_URL,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  supabaseJwksUrl: process.env.SUPABASE_JWKS_URL,
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN,
  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareZoneId: process.env.CLOUDFLARE_ZONE_ID,
  jwtTestSecret:
    process.env.JWT_TEST_SECRET ??
    (process.env.NODE_ENV === 'test' ? 'test-only-signing-secret-not-for-production' : undefined),
  storageTimeoutMs: positiveInteger(process.env.STORAGE_TIMEOUT_MS, 2000),
};

export function requireDatabaseUrl(testMode = false): string {
  const url = testMode ? env.testDatabaseUrl : env.databaseUrl;
  if (!url) {
    const name = testMode ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
    throw new Error(`${name} must be configured`);
  }
  return url;
}
