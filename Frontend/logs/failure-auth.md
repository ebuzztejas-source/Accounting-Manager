# failure-auth.md

## 1. `sessionStorage is not defined` / `localStorage is not defined` (8 tests) — FIXED
- **Test:** all of `src/api/auth.test.ts` storage-dependent cases.
- **Layer:** test infrastructure — vitest `environment: 'node'` has no Web Storage.
- **Fix:** added `// @vitest-environment jsdom` pragma. Re-run: 8/8 pass.

## 2. Typecheck errors in new test files — FIXED
- Unused imports (`HttpResponse`, `React`, `ForbiddenPage`), `onUnhandledRequest`
  not in msw v3 `listen()` options type.
- **Layer:** test code. Fix: removed unused imports/options. `tsc --noEmit` clean.

## 3. Real backend call: `POST /auth/login` (valid email, wrong password) → 500 — INFRASTRUCTURE
- **Request:** `POST http://localhost:4000/api/v1/auth/login {"email":"a@b.com","password":"wrongpassword"}`
- **Response:** `{"error":{"code":"INTERNAL","message":"An unexpected error occurred.","requestId":"62c8441d-f29d-4ed3-b72c-1d938e3cf394","layer":"infrastructure"}}`
- **Diagnosis:** `TEST_DATABASE_URL` is still `transaction_read_only=on`; login writes
  `refresh_tokens` + audit rows → PG 25006. Not a code bug.
- Verified working real calls (same session):
  - `POST /auth/login` bad email → 400 `VALIDATION_ERROR`, requestId `req-real-test-001` echoed ✅
  - `GET /auth/me` bogus bearer → 401 `UNAUTHENTICATED`, requestId `908607ae-b516-4192-a6af-bd108160f5ac` ✅
- Also fixed en route: `JWT_SECRET` was missing from `.env` (added a generated 96-hex value);
  without it every authenticated call 500s.
