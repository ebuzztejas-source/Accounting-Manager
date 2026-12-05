# Backend standards

## Project layout

Keep the backend in `Backend/` and organize implementation by responsibility:

- `src/config/`: validated runtime configuration.
- `src/models/`: persistence-facing models and row types.
- `src/controllers/`: HTTP handlers and request/response mapping.
- `src/services/`: business rules and transaction orchestration.
- `src/modules/`: cross-cutting modules and focused feature tests.
- `src/db.ts`: PostgreSQL pool, query instrumentation, and transactions.
- `db/migrations/`: ordered, immutable migration files.
- `scripts/`: migration and test-log commands.
- `tests/helpers/`: app, company, login, and authorization helpers.

## Database and migrations

- `db/migrations/001_schema.sql` is the initial schema and must not be edited. Make all schema changes in a new `002_*.sql` migration (and increment the prefix for later migrations).
- Run migrations in lexical order. The runner creates `schema_migrations`, takes a PostgreSQL advisory lock, and applies each unapplied migration and its tracking row in one transaction. A failed migration is rolled back and reported.
- `npm run migrate` uses `DATABASE_URL`; `npm run migrate:test` uses `TEST_DATABASE_URL`.
- PostgreSQL `NUMERIC` values must remain strings at the driver boundary. Do not convert database money values to JavaScript `number`.
- Use `withTx(ctx, fn)` for multi-query writes. It begins a transaction, sets transaction-local `app.user_id` and `app.request_id`, commits on success, and rolls back on failure.
- All query calls go through the instrumented helper. Queries slower than 200 ms are logged at warn level with SQL and duration. Parameter values are never logged; diagnostics show them as redacted placeholders.

## Tenant isolation and authorization

- Every business query filters on `company_id`. Use the verified `X-Company-Id` header after authenticating the bearer token and checking an active `company_users` membership.
- Never trust a company ID from a request body or token claim. The company ID in the body must not override the verified header.
- Scope record lookups by both the record ID and company ID. Return 404 for records outside the active company to avoid revealing another tenant's data.
- Use role middleware for role-restricted operations. Return 401 when authentication is missing or invalid and 403 when the verified role is insufficient.

## Authentication and users

- Hash passwords with Argon2id and require at least 10 characters. After five failed password attempts, lock the account for 15 minutes. Return the same login error for an unknown email and a wrong password, and rate-limit login to 10 attempts per minute per IP.
- Access JWTs last 15 minutes. Refresh tokens contain 64 random bytes, are stored only as SHA-256 hashes, and expire after seven days. Rotate them on refresh; reuse of a revoked token revokes every active refresh token for that user.
- `BOOTSTRAP_TOKEN` protects first-owner bootstrap, which is permitted only while `users` is empty. Bootstrap currently creates the initial user only; company creation and membership require a separate onboarding flow.
- Authenticate the bearer token before checking `X-Company-Id`. Company-scoped middleware verifies an active `company_users` membership and attaches its company and role to the request. Permission checks use the single map in `src/lib/permissions.ts`; routes must call `requirePermission(...)` rather than hardcoding role decisions.
- The supported company roles are `owner`, `accountant`, `data_entry`, `hr_payroll`, and `viewer`. The permission map is based on the existing frontend permission matrix and is tested across every role.
- Record successful and failed logins in `audit_logs` with request IP and user agent. Never log passwords, access tokens, refresh tokens, or bootstrap credentials. Configure a production `JWT_SECRET` of at least 32 characters and a strong `BOOTSTRAP_TOKEN`; test-only signing/bootstrap defaults must not be used in production.
- User listing, invitations, role changes, and deactivation are scoped to the verified company. Preserve at least one active owner in each company.

## Query and write patterns

- Do not issue N+1 queries. Batch related reads with joins or `WHERE id = ANY($1)` and insert collections with one `unnest` or multi-row `VALUES` statement.
- Select only the columns needed. Never use `SELECT *` in list endpoints.
- Lists use keyset pagination: `?limit=50&cursor=<opaque>`. The default limit is 50; enforce a maximum of 100. Return `{ "nextCursor": ... }` in `meta`.
- Financial POST endpoints require `Idempotency-Key`. Store a canonical request hash and response per company and key. A repeat with the same body returns the stored response; reuse with a different body returns 409. Perform the idempotency record and financial write in the same transaction.

## Money and date formats

- Perform all money arithmetic with `decimal.js` and `ROUND_HALF_UP` to two decimal places. Sum rounded line totals; do not sum unrounded intermediate line values.
- Money fields in JSON are decimal strings, for example `"1250000.00"`, never JSON numbers.
- Persist numeric values as decimal strings and read them from PostgreSQL as strings.
- Dates are ISO calendar dates (`YYYY-MM-DD`). Timestamps are UTC.

## Errors and API responses

- Successful responses use `{ "data": ..., "meta": ... }`.
- Errors use `{ "error": { "code", "message", "details", "requestId", "layer" } }`.
- Supported codes/statuses: `VALIDATION_ERROR` (400 or 422), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `PERIOD_LOCKED` (422), `UNBALANCED` (422), `RATE_LIMITED` (429), and `INTERNAL` (500).
- Map PostgreSQL `23505` to `CONFLICT`, `23503` to `CONFLICT` with a hint, `23514` to a 422 validation error, and `P0001` to `PERIOD_LOCKED`.
- In production, do not return stack traces or internal SQL errors. Preserve request IDs in the `X-Request-Id` header and error payload.

## Health, readiness, logging, and caching

- `GET /health` is liveness-only and must not access the database.
- `GET /ready` checks PostgreSQL (`SELECT 1`) and Supabase Storage; return 503 if either dependency is unavailable.
- API routes use the `/api/v1` prefix.
- Pino writes JSON logs to stdout and, in development, `logs/app.log`. Redact password, token, authorization, and cookie fields.
- Every completed request log includes `requestId`, `userId`, `companyId`, `method`, `route`, `status`, `durationMs`, `dbMs`, and `queryCount`.
- In test mode, return `X-Query-Count` for each request.
- Use the LRU cache wrapper with TTL and company/version namespacing. Call `bumpVersion(companyId)` after changing company-scoped data.

## Tests and scripts

Backend package scripts:

- `npm test`: all tests.
- `npm run test:feature -- foundation`: one feature; writes full output to `logs/test-foundation.log` and machine-readable results to `logs/test-foundation.json`.
- `npm run typecheck`: TypeScript check.
- `npm run lint`: ESLint.
- `npm run migrate` / `npm run migrate:test`: apply migrations to the selected database.

Tests must be independent of execution order. Vitest global setup applies `TEST_DATABASE_URL` migrations once before tests. `tests/helpers` provides `createTestApp()`, `createTestCompany()` (user, company, membership), `loginAs(role, userId)`, and `authHeaders(token, companyId)`.

## TEST AND LOG PROTOCOL (mandatory for every feature)

1. Write Vitest tests in `src/modules/<feature>/<feature>.test.ts` for every rule and endpoint introduced by the feature. Cover validation (400/422), missing token (401), wrong role (403), another company's record (404), and a double-submit or concurrency case where applicable.
2. Run `npm run test:feature -- <feature>`. The command must write `logs/test-<feature>.log` (full output) and `logs/test-<feature>.json` (machine-readable results).
3. For every failing test, write or append `logs/failure-<feature>.md` with the test name; request method, URL, and body; response; request ID; last SQL and redacted params from debug output; stack trace; and diagnosis naming the failing layer (`route/validation`, `auth`, `service`, `repository/SQL`, `database trigger/constraint`, or `infrastructure`). Fix the root cause, rerun until passing, and mark each entry `FIXED`. Never weaken a test or database rule to make it pass.
4. Run `npm run typecheck` and `npm run lint`; fix all failures.
5. Finish with a FEATURE REPORT listing endpoints (method + path), tables touched, tests passed/total, the three slowest queries and durations, and known gaps.
