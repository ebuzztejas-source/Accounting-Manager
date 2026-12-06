# E2E failure — accounting-reports

- **Test:** journal post+reverse, lock month, locked posting blocked, reports, exports
- **Failing step:** setup
- **Expected:** see spec accounting-reports.spec.ts step "setup"
- **What happened:** test ended with status failed; see logs/e2e-accounting-reports.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\accounting-reports-account-6718d-ing-blocked-reports-exports-chromium\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- POST http://localhost:4000/api/v1/auth/refresh -> 401 (334ms) reqId=5df23a1f-db21-4b7a-a8d5-6c341ae29a45

## Console errors
- Failed to load resource: the server responded with a status of 401 (Unauthorized)

## Page errors
- none

## Failed requests
- POST http://localhost:4000/api/v1/auth/refresh :: net::ERR_ABORTED

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796593069576,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"5df23a1f-db21-4b7a-a8d5-6c341ae29a45","userId":null,"companyId":null,"method":"POST","route":"/auth/refresh","status":401,"durationMs":324.96,"dbMs":323.08,"queryCount":5,"msg":"request completed"}`

## Diagnosis — failing layer: **contract mismatch or backend validation**
