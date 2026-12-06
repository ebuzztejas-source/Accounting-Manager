# E2E failure — permissions

- **Test:** Viewer sees allowed pages and is blocked from forbidden URLs
- **Failing step:** permission matrix on guarded routes
- **Expected:** see spec permissions.spec.ts step "permission matrix on guarded routes"
- **What happened:** test ended with status failed; see logs/e2e-permissions.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\permissions-permissions-Vi-a6e60-blocked-from-forbidden-URLs-chromium\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- POST http://localhost:4000/api/v1/auth/refresh -> 200 (631ms) reqId=78c56974-654e-40cc-970c-9304eddb6526
- GET http://localhost:4000/api/v1/companies -> 200 (65ms) reqId=b0efd22c-e555-4c81-810b-080c8e32963f
- GET http://localhost:4000/api/v1/reports/profit-loss?from=2026-12-01&to=2026-12-31 -> 403 (66ms) reqId=e5807202-3f82-4ab0-90fe-9c892dad6088
- GET http://localhost:4000/api/v1/audit?limit=5 -> 403 (82ms) reqId=3fa4a930-ef56-4a00-99ac-5855ec885515
- GET http://localhost:4000/api/v1/reports/profit-loss?from=2026-11-01&to=2026-11-30 -> 403 (93ms) reqId=dde1a559-c6da-4c06-a87d-07acbe150a65
- GET http://localhost:4000/api/v1/reports/balances-owed?asOf=2026-12-06 -> 403 (94ms) reqId=80ac9284-7436-43cf-935d-944de8e8f640
- GET http://localhost:4000/api/v1/reports/cash-position?asOf=2026-12-06 -> 403 (102ms) reqId=6128d717-c89d-4636-8739-34bc6d2ede33
- GET http://localhost:4000/api/v1/dashboard -> 403 (109ms) reqId=443ea688-5a38-4f65-ba56-fb9d2a27b12d

## Console errors
- Failed to load resource: the server responded with a status of 403 (Forbidden)
- Failed to load resource: the server responded with a status of 403 (Forbidden)
- Failed to load resource: the server responded with a status of 403 (Forbidden)
- Failed to load resource: the server responded with a status of 403 (Forbidden)
- Failed to load resource: the server responded with a status of 403 (Forbidden)
- Failed to load resource: the server responded with a status of 403 (Forbidden)

## Page errors
- none

## Failed requests
- none

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796593694487,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"78c56974-654e-40cc-970c-9304eddb6526","userId":null,"companyId":null,"method":"POST","route":"/api/v1/auth/refresh","status":200,"durationMs":619.75,"dbMs":616.45,"queryCount":8,"msg":"request completed"}`
- `{"level":30,"time":1796593694808,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"b0efd22c-e555-4c81-810b-080c8e32963f","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":null,"method":"GET","route":"/api/v1/companies","status":200,"durationMs":73.68,"dbMs":69.7,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796593694809,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"e5807202-3f82-4ab0-90fe-9c892dad6088","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/reports/profit-loss","status":403,"durationMs":67,"dbMs":64.41,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796593694820,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"3fa4a930-ef56-4a00-99ac-5855ec885515","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/audit","status":403,"durationMs":3.24,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796593694827,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"dde1a559-c6da-4c06-a87d-07acbe150a65","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/reports/profit-loss","status":403,"durationMs":84.3,"dbMs":80.25,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796593694837,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"80ac9284-7436-43cf-935d-944de8e8f640","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/reports/balances-owed","status":403,"durationMs":89.55,"dbMs":74.17,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796593694838,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"6128d717-c89d-4636-8739-34bc6d2ede33","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/reports/cash-position","status":403,"durationMs":85.54,"dbMs":70.53,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796593694846,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"443ea688-5a38-4f65-ba56-fb9d2a27b12d","userId":"4a62f376-21df-4252-a17a-43c69389e9da","companyId":"746ab736-d436-4e29-bf41-e6e7a690f5c8","method":"GET","route":"/dashboard","status":403,"durationMs":91.75,"dbMs":70.85,"queryCount":1,"msg":"request completed"}`

## Diagnosis — failing layer: **contract mismatch or backend validation**
