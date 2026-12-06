/**
 * bench.ts — B13 load benchmark.
 *
 * Spawns the backend (NODE_ENV=test -> TEST_DATABASE_URL), ensures bench
 * fixtures exist in the 'PERF LOAD CO' company, then runs autocannon
 * (20 connections, 15s) against the spec endpoint list plus timed loops for
 * POST endpoints that cannot be repeated identically (invoice post, payment).
 *
 * Usage: npx tsx scripts/bench.ts [--tag before|after] [--duration 15] [--connections 20]
 * Writes/appends logs/bench-YYYY-MM-DD.md
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import autocannon from 'autocannon';
import { Pool } from 'pg';

process.env.NODE_ENV = 'test';
const { env } = await import('../src/config/env.js');
const { signTestToken } = await import('../src/modules/auth/auth.middleware.js');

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
const TAG = argValue('--tag') ?? 'run';
const DURATION = Number(argValue('--duration') ?? '15');
const CONNECTIONS = Number(argValue('--connections') ?? '20');
const PORT = Number(process.env.BENCH_PORT ?? 4199);
const BASE = `http://127.0.0.1:${PORT}`;
const COMPANY_NAME = 'PERF LOAD CO';

const pool = new Pool({ connectionString, max: 4 });

interface BenchResult {
  endpoint: string;
  method: string;
  p50: number;
  p95: number; // autocannon emits p97_5; used as conservative p95 proxy
  p99: number;
  rps: number;
  errors: number;
  note?: string;
}

const results: BenchResult[] = [];

function pct(hist: Record<string, number>, keys: string[]): number {
  for (const k of keys) {
    const v = hist[k];
    if (typeof v === 'number') return v;
  }
  return NaN;
}

async function runAutocannon(
  endpoint: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<void> {
  const init: autocannon.Options = {
    url: `${BASE}${path}`,
    connections: CONNECTIONS,
    duration: DURATION,
    method: method as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    headers,
    timeout: 30,
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { ...headers, 'Content-Type': 'application/json' };
  }
  const result = await autocannon(init);
  const lat = (result as unknown as { latency: Record<string, number> }).latency ?? {};
  results.push({
    endpoint,
    method,
    p50: pct(lat, ['p50', 'median']),
    p95: pct(lat, ['p95', 'p97_5']),
    p99: pct(lat, ['p99', 'p99_9']),
    rps: result.throughput.average,
    errors: result.errors + result.timeouts + result.non2xx,
  });
  console.log(`${method} ${path} done: ${result.requests.average.toFixed(1)} req/s, ${result.errors} errors`);
}

async function timeLoop(
  endpoint: string,
  label: string,
  iterations: number,
  fn: () => Promise<number>,
): Promise<void> {
  const durations: number[] = [];
  let errors = 0;
  for (let i = 0; i < iterations; i++) {
    try {
      durations.push(await fn());
    } catch {
      errors++;
    }
  }
  durations.sort((a, b) => a - b);
  const pick = (p: number) => durations[Math.min(durations.length - 1, Math.floor(durations.length * p))] ?? NaN;
  results.push({
    endpoint,
    method: 'POST',
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    rps: durations.length / (durations.reduce((a, b) => a + b, 0) / 1000 || 1),
    errors,
    note: label,
  });
  console.log(`${label}: ${durations.length} ok, ${errors} errors`);
}

async function main(): Promise<void> {
  const client = await pool.connect();
  let server: ChildProcess | undefined;
  try {
    // ---- fixtures -------------------------------------------------------
    const company = await client.query<{ id: string }>(
      'SELECT id FROM companies WHERE name = $1 ORDER BY created_at LIMIT 1',
      [COMPANY_NAME],
    );
    const companyId = company.rows[0]?.id;
    if (!companyId) throw new Error(`company '${COMPANY_NAME}' not found — run scripts/seed-load.ts first`);

    const user = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name)
       VALUES ('bench@perf-load.test', 'bench', 'Bench User')
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id`,
      [],
    );
    const userId = user.rows[0]!.id;
    await client.query(
      `INSERT INTO company_users (company_id, user_id, role)
       VALUES ($1, $2, 'owner') ON CONFLICT (company_id, user_id) DO NOTHING`,
      [companyId, userId],
    );
    const token = await signTestToken(userId, 'owner', '2h');
    const headers = {
      Authorization: `Bearer ${token}`,
      'X-Company-Id': companyId,
    };

    // bench payment target: posted invoice with huge balance
    const payInvoice = await client.query<{ id: string }>(
      `SELECT id FROM invoices WHERE company_id = $1 AND number = 'BENCH-PAY-INV'`,
      [companyId],
    );
    let payInvoiceId: string | undefined = payInvoice.rows[0]?.id;
    if (!payInvoiceId) {
      const contact = await client.query<{ id: string }>(
        `SELECT id FROM contacts WHERE company_id = $1 LIMIT 1`,
        [companyId],
      );
      const ins = await client.query<{ id: string }>(
        `INSERT INTO invoices (company_id, number, contact_id, issue_date, due_date,
                               status, subtotal, tax_total, total, amount_paid)
         VALUES ($1, 'BENCH-PAY-INV', $2, '2025-01-01', '2025-02-01',
                 'posted', 999999999999, 0, 999999999999, 0) RETURNING id`,
        [companyId, contact.rows[0]!.id],
      );
      payInvoiceId = ins.rows[0]!.id;
    }
    if (!payInvoiceId) throw new Error('could not create bench payment invoice');
    const cashAccount = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 AND code = '1010' LIMIT 1`,
      [companyId],
    );
    const cashId = cashAccount.rows[0]!.id;
    const arAccount = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE company_id = $1 AND system_key = 'AR' LIMIT 1`,
      [companyId],
    );
    const arId = arAccount.rows[0]!.id;

    // bench draft invoices for POST /invoices/:id/post (30 unique posts)
    const drafts: string[] = [];
    const contactId = (await client.query<{ id: string }>(
      `SELECT id FROM contacts WHERE company_id = $1 LIMIT 1`, [companyId],
    )).rows[0]!.id;
    for (let i = 0; i < 30; i++) {
      const d = await client.query<{ id: string }>(
        `INSERT INTO invoices (company_id, number, contact_id, issue_date, due_date,
                               status, subtotal, tax_total, total)
         VALUES ($1, $2, $3, '2025-01-01', '2025-02-01', 'draft', 1000, 180, 1180)
         RETURNING id`,
        [companyId, `BENCH-DRAFT-${Date.now()}-${i}`, contactId],
      );
      drafts.push(d.rows[0]!.id);
    }

    // ---- server -----------------------------------------------------------
    server = spawn('npx', ['tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));
    // wait for health
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        const r = await fetch(`${BASE}/health`);
        if (r.ok) break;
      } catch { /* not up yet */ }
      if (Date.now() > deadline) throw new Error('server did not start in 60s');
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log('server up');

    // warmup
    await fetch(`${BASE}/api/v1/invoices?limit=25`, { headers });
    await fetch(`${BASE}/api/v1/search?q=INV-LOAD&limit=5`, { headers });

    // ---- GET benchmarks (autocannon, 20 conn x 15s) ------------------------
    const gets: Array<[string, string, Record<string, string>?]> = [
      ['GET invoices list', '/api/v1/invoices?limit=25'],
      ['GET bills list', '/api/v1/bills?limit=25'],
      ['GET receipts search', '/api/v1/receipts?q=INV&limit=25'],
      ['GET global search', '/api/v1/search?q=INV-LOAD&limit=5'],
      ['GET ledger account', `/api/v1/ledger/accounts/${arId}?limit=50`],
      ['GET trial balance', '/api/v1/reports/trial-balance'],
      ['GET profit-loss', '/api/v1/reports/profit-loss?from=2025-01-01&to=2025-12-31'],
      ['GET dashboard', '/api/v1/dashboard'],
    ];
    for (const [label, path, extra] of gets) {
      await runAutocannon(label, 'GET', path, { ...headers, ...(extra ?? {}) });
    }

    // ---- POST benchmarks ----------------------------------------------------
    // payments: real posts, no idempotency key, tiny allocation against huge invoice
    await runAutocannon('POST payment', 'POST', '/api/v1/payments', headers, {
      direction: 'received',
      contactId,
      accountId: cashId,
      date: '2025-06-01',
      amount: '0.01',
      method: 'bank',
      allocations: [{ invoiceId: payInvoiceId, amount: '0.01' }],
    });

    // invoice post: autocannon cannot vary the URL, so time 30 unique drafts
    await timeLoop('POST invoice post', 'POST /invoices/:id/post x30 drafts', 30, async () => {
      const id = drafts.shift();
      if (!id) throw new Error('out of drafts');
      const started = performance.now();
      const res = await fetch(`${BASE}/api/v1/invoices/${id}/post`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': `bench-post-${id}` },
        body: '{}',
      });
      const ms = performance.now() - started;
      if (!res.ok) throw new Error(`post failed ${res.status}`);
      return ms;
    });

    writeReport(TAG, results);
  } finally {
    server?.kill();
    client.release();
    await pool.end();
  }
}

function writeReport(tag: string, rows: BenchResult[]): void {
  const dir = resolve(process.cwd(), 'logs');
  mkdirSync(dir, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const file = resolve(dir, `bench-${date}.md`);
  const lines = [
    '',
    `## ${tag.toUpperCase()} — ${new Date().toISOString()}`,
    '',
    '| endpoint | method | p50 ms | p95* ms | p99 ms | req/s | errors | note |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.endpoint} | ${r.method} | ${r.p50.toFixed(1)} | ${r.p95.toFixed(1)} | ${r.p99.toFixed(1)} | ${r.rps.toFixed(1)} | ${r.errors} | ${r.note ?? ''} |`,
    ),
    '',
    '\\* autocannon emits p97_5 (no exact p95); used as a conservative p95 proxy. POST /invoices/:id/post measured over 30 unique drafts (autocannon cannot vary URLs).',
    '',
  ];
  appendFileSync(file, lines.join('\n'));
  console.log(`wrote ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
