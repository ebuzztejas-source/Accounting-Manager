# AccountingManager Backend

Express + PostgreSQL (Supabase) backend for the AccountingManager app.
TypeScript, `pg` pool, `jose` JWT auth, `vitest` integration tests against a
real database.

## Setup

```bash
npm install
cp .env.example .env   # fill in DATABASE_URL / TEST_DATABASE_URL etc.
npm run migrate        # apply db/migrations/*.sql
npm run dev            # tsx watch server.ts  (default :4000)
```

Required env: `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS` (production).
See `.env.example` for the full list. `npm run migrate:test` targets
`TEST_DATABASE_URL`.

## Scripts

| command | purpose |
|---|---|
| `npm run dev` | dev server with watch |
| `npm start` | production server |
| `npm run migrate` / `migrate:test` | run SQL migrations |
| `npm test` | full vitest suite |
| `npm run test:feature -- <name>` | one feature: writes `logs/test-<name>.log` + `.json` |
| `npm run typecheck` / `npm run lint` | tsc / eslint |
| `npx tsx scripts/seed-load.ts` | perf dataset (~200k journal lines) |
| `npx tsx scripts/bench.ts --tag before` | autocannon benchmark → `logs/bench-<date>.md` |
| `npx tsx scripts/explain.ts` | EXPLAIN ANALYZE slow queries → `logs/explain-*.txt` |

## Tests

Tests are real DB integration tests and **skip** when `TEST_DATABASE_URL` is
unset. Feature protocol per `docs/STANDARDS.md`: run
`npm run test:feature -- <module>`, inspect `logs/test-<module>.log|json`,
and record failures in `logs/failure-<module>.md`.

## Logs

Pino JSON logs on stdout. Every request logs `requestId`, `userId`,
`companyId`, `route`, `status`, `durationMs`, `dbMs`, `queryCount` on
completion; slow queries (>200 ms) are warn-logged with SQL + duration.
Query-level debug lines include the SQL text (params redacted).
Test artifacts live in `logs/`.

## HTTP hardening

- Rate limits: login 10/min/IP; all authenticated routes 300/min/user;
  exports 10/min/user → `429` + `Retry-After` (`RATE_LIMIT_PER_MIN`,
  `EXPORTS_RATE_LIMIT_PER_MIN`).
- `helmet` headers, CORS allow-list from `CORS_ORIGINS` (no wildcard in
  production — empty list denies cross-origin), 1 MB JSON body limit
  (413 beyond), 30 s request timeout.
- Errors never leak stack traces, SQL or constraint names in production;
  full detail stays in logs keyed by `requestId`.
- Graceful shutdown on SIGINT/SIGTERM: stop worker → close server → close pool.

## API docs

- `GET /openapi.json` — OpenAPI 3.0 generated from the live route table.
- `GET /docs` — Swagger UI.

## Deploy

Build-free (`tsx`) or compile; set `NODE_ENV=production`, `DATABASE_URL`,
`JWT_SECRET` (≥32 chars), `CORS_ORIGINS`, Supabase + storage vars. Run
`npm run migrate` on deploy. Health: `GET /health`, readiness `GET /ready`.
