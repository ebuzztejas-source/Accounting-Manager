import dotenv from 'dotenv';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(process.cwd(), '.env') });

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = {
  nodeEnv,
  port: positiveInteger(process.env.PORT, 4000),
  pgPoolMax: positiveInteger(process.env.PG_POOL_MAX, 10),
  statementTimeoutMs: positiveInteger(process.env.STATEMENT_TIMEOUT_MS, 15_000),
  idleInTransactionTimeoutMs: positiveInteger(
    process.env.IDLE_IN_TRANSACTION_TIMEOUT_MS,
    60_000,
  ),
  databaseUrl: process.env.DATABASE_URL,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  supabaseUrl: process.env.SUPABASE_URL,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  supabaseJwksUrl: process.env.SUPABASE_JWKS_URL,
  jwtSecret: process.env.JWT_SECRET,
  bootstrapToken:
    process.env.BOOTSTRAP_TOKEN ??
    (process.env.NODE_ENV === 'test' ? 'test-bootstrap-token' : undefined),
  backupReportToken:
    process.env.BACKUP_REPORT_TOKEN ??
    (process.env.NODE_ENV === 'test' ? 'test-backup-report-token' : undefined),
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN,
  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareZoneId: process.env.CLOUDFLARE_ZONE_ID,
  jwtTestSecret:
    process.env.JWT_TEST_SECRET ??
    (process.env.NODE_ENV === 'test' ? 'test-only-signing-secret-not-for-production' : undefined),
  storageTimeoutMs: positiveInteger(process.env.STORAGE_TIMEOUT_MS, 2000),
  storageDriver:
    process.env.STORAGE_DRIVER ?? (nodeEnv === 'test' ? 'memory' : 's3'),
  storageEndpoint: process.env.STORAGE_ENDPOINT,
  storageRegion: process.env.STORAGE_REGION,
  storageBucket: process.env.STORAGE_BUCKET,
  storageAccessKey: process.env.STORAGE_ACCESS_KEY,
  storageSecretKey: process.env.STORAGE_SECRET_KEY,
  storageForcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== 'false',
  corsOrigins: (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  rateLimitPerMin: positiveInteger(process.env.RATE_LIMIT_PER_MIN, 300),
  loginRateLimitPerMin: positiveInteger(process.env.LOGIN_RATE_LIMIT_PER_MIN, 10),
  exportsRateLimitPerMin: positiveInteger(process.env.EXPORTS_RATE_LIMIT_PER_MIN, 10),
  requestTimeoutMs: positiveInteger(process.env.REQUEST_TIMEOUT_MS, 30_000),
  appBaseUrl: process.env.APP_BASE_URL ?? 'http://localhost:3000',
  smtpHost: process.env.SMTP_HOST,
  smtpPort: positiveInteger(process.env.SMTP_PORT, 587),
  smtpUser: process.env.SMTP_USER,
  smtpPassword: process.env.SMTP_PASSWORD,
  mailFrom: process.env.MAIL_FROM,
  mailFromName: process.env.MAIL_FROM_NAME ?? 'Accounting Manager',
  approvalReminderHours: positiveInteger(process.env.APPROVAL_REMINDER_HOURS, 24),
};

export function requireDatabaseUrl(testMode = false): string {
  const url = testMode ? env.testDatabaseUrl : env.databaseUrl;
  if (!url) {
    const name = testMode ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
    throw new Error(`${name} must be configured`);
  }
  return url;
}

/** Fail fast with a clear message when required production config is missing. */
export function validateEnv(): void {
  const problems: string[] = [];
  if (env.nodeEnv === 'production') {
    if (!env.databaseUrl) problems.push('DATABASE_URL is required');
    if (!env.jwtSecret) problems.push('JWT_SECRET is required');
    if (!env.corsOrigins.length) {
      problems.push('CORS_ORIGINS must list allowed origins (no wildcard in production)');
    }
    if (env.jwtSecret && env.jwtSecret.length < 32) {
      problems.push('JWT_SECRET must be at least 32 characters');
    }
  }
  if (problems.length) {
    throw new Error(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
  }
}
