# I6 Failure log — reports, dashboard, exports, audit, backups

## 1. Component/API tests silently took the mock path (7 failures)

**Status: FIXED**

- **Test/step:** all component tests in `src/api/reports_ui.test.tsx` (report viewer, dashboard, audit, backups) + the `isBalanced=false` assertion.
- **Expected:** requests hit MSW handlers at `http://localhost:4000/api/v1/...`.
- **What happened:** `seen.length === 0` (no HTTP request fired), `balanced` came back `true` for a payload with `isBalanced: false` (mock report always returns `balanced: true`), component tests timed out waiting for data.
- **Request:** none — no fetch was ever issued.
- **Diagnosis:** **test infrastructure layer**. The test file statically imported `AuthContext`/`Toast`/`session`, which transitively load `api/client.ts` *before* `vi.stubEnv('VITE_USE_MOCK','false')` executes. `USE_MOCK` was therefore `true`, `isModuleMocked()` returned true for `reports`/`dashboard`/`audit`/`backups`, and every call took the `mockHandler` path (or mockDb slice) instead of real fetch.
- **Fix:** all app-module imports in the test are now dynamic (`await import(...)` inside `beforeAll`/tests), matching the pattern used by `banking_payroll.test.ts`. Verified: MSW handlers now receive the requests and `isBalanced:false` maps through.

## 2. Export polling tests — fake timers broke `fetch`, poll-count assertion off-by-one

**Status: FIXED**

- **Test/step:** "failed job surfaces the error…", "aborting stops polling…", "poll reaches done…".
- **Expected:** deterministic poll timing without real 2 s waits.
- **What happened:** `vi.useFakeTimers()` froze undici `fetch` internals → `requestExport`/`runExportAndDownload` hung (5 s timeouts). In the abort test, `polls` was 2 after 2500 ms because the first backoff (2000 ms) had already elapsed — the assertion expected 1.
- **Diagnosis:** **test design layer**, not product code.
- **Fix:** added `PollOptions.baseDelayMs` to `pollExportJob` (production default still 2000 ms → 10 s cap); tests pass `baseDelayMs: 5`/`20` with real timers. Abort test now snapshots the poll count before aborting and asserts it stays flat.

## 3. Build warnings — ineffective dynamic imports in `reports.ts`

**Status: FIXED**

- **What happened:** `vite build` warned that `src/lib/money.ts`/`dates.ts` were both statically and dynamically imported (dynamic import can't code-split).
- **Fix:** `reports.ts` now imports `addMoney/subMoney/sumMoney/cmpMoney/daysBetween/TODAY_ISO` statically; dynamic `await import()` calls removed. Build is back to the single pre-existing >500 kB chunk warning.
