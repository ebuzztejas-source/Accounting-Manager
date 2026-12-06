# I5 Failure log — banking, payroll & accounting

## 1. `previewBankStatementCsv` — multipart body could not reach MSW handlers

**Status: FIXED**

- **Test/step:** `src/api/banking_payroll.test.ts` → "preview reports bad rows; re-import adds 0 rows and counts duplicates" — `POST /api/v1/bank/statements/preview`
- **Expected:** MSW handler receives the multipart `FormData` (`file` field) and returns the `StatementPreview` payload.
- **What happened (attempt 1):** `ApiClientError: fetch failed` — jsdom's `FormData`/`File`/`Blob` are not undici's implementations, so `fetch()` could not serialize the body. Node's `node:buffer`/`undici` stubs were tried next.
- **What happened (attempt 2):** `TypeError: Content-Type was not one of "multipart/form-data" or "application/x-www-form-urlencoded"` — the npm `undici` package's `FormData` has a different brand than Node's built-in undici, so `instanceof FormData` checks and serialization both failed; the request was sent as JSON and MSW threw during handler lookup (500).
- **Request:** `POST http://localhost:4000/api/v1/bank/statements/preview`, `Content-Type: application/json`, body `{}` (FormData never serialized).
- **Response:** MSW handler lookup exception → 500.
- **Diagnosis:** **test infrastructure layer** — jsdom globals vs Node's built-in undici fetch. Not a product bug: real browsers serialize `FormData` correctly, and `client.ts` correctly skips `Content-Type` for FormData bodies (browser sets the multipart boundary).
- **Fix:** the import test now stubs `globalThis.fetch` for the two `/bank/statements*` calls only, asserting method, URL, `X-Company-Id`, `X-Request-Id`, and the `FormData` fields (`file`, `bankAccountId`, `mapping` JSON) directly before returning the envelope. MSW still covers every other I5 endpoint.
