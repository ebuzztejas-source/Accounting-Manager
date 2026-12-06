# failure-transactions.md

## FIXED — receipt upload test could not intercept the presigned PUT

- **Test/step:** `transactions.test.ts > receipt upload runs presign → PUT → confirm`
- **Expected:** presign → PUT to uploadUrl → confirm, attachment returned.
- **What happened:** `ApiClientError: Network error during upload` — jsdom's `XMLHttpRequest` does not go through MSW's fetch/http interceptors, so the PUT to `https://r2.example.com/...` attempted a real network call (OPTIONS preflight unhandled).
- **requestId:** n/a (MSW/XHR layer).
- **Diagnosis — LAYER: test infrastructure.** Not a product bug: in a real browser XHR reaches the presigned R2 URL fine. Fixed by stubbing `XMLHttpRequest` in the test (records progress + success) and asserting presign/confirm ordering; the PUT itself is a plain authenticated-less upload to a presigned URL.
