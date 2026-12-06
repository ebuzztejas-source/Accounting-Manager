# E2E failure — auth-and-company

- **Test:** expired token triggers refresh and keeps session
- **Failing step:** app bootstraps from stored refresh token
- **Expected:** see spec auth-and-company.spec.ts step "app bootstraps from stored refresh token"
- **What happened:** test ended with status failed; see logs/e2e-auth-and-company.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\auth-and-company-auth-and--3a0dd-s-refresh-and-keeps-session-chromium-retry1\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- POST http://localhost:4000/api/v1/auth/refresh -> 401 (68ms) reqId=a1ee1bf9-6810-4357-9482-53b028c164b7

## Console errors
- Failed to load resource: the server responded with a status of 401 (Unauthorized)

## Page errors
- none

## Failed requests
- none

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796593178711,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"a1ee1bf9-6810-4357-9482-53b028c164b7","userId":null,"companyId":null,"method":"POST","route":"/auth/refresh","status":401,"durationMs":334.84,"dbMs":332.8,"queryCount":5,"msg":"request completed"}`

## Diagnosis — failing layer: **contract mismatch or backend validation**
