# E2E failure — banking

- **Test:** transfer → CSV import → reconcile to 0.00 → complete → report
- **Failing step:** create bank transfer via UI
- **Expected:** see spec banking.spec.ts step "create bank transfer via UI"
- **What happened:** test ended with status failed; see logs/e2e-banking.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\banking-banking-transfer-→-3ad04-to-0-00-→-complete-→-report-chromium-retry1\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- GET http://localhost:4000/api/v1/reports/profit-loss?from=2026-11-01&to=2026-11-30 -> 200 (88ms) reqId=cb88c15f-907d-4f8f-9166-919f0013e0c6
- GET http://localhost:4000/api/v1/reports/balances-owed?asOf=2026-12-06 -> 200 (76ms) reqId=e717de39-f38c-43b4-b69f-a6b9ea9ff1db
- GET http://localhost:4000/api/v1/reports/cash-position?asOf=2026-12-06 -> 200 (81ms) reqId=8a6ca896-a1e1-41a5-9bd4-d7f256b1fadc
- GET http://localhost:4000/api/v1/dashboard -> 200 (82ms) reqId=80afc5b0-7146-440e-b650-0d10f0c49a44
- GET http://localhost:4000/api/v1/companies -> 200 (100ms) reqId=94914f38-2f7d-454e-9590-84f82f9ee99e
- GET http://localhost:4000/api/v1/audit?limit=5 -> 200 (510ms) reqId=1d989988-5871-4b29-a3d9-a12808f35a2c
- POST http://localhost:4000/api/v1/auth/refresh -> 200 (545ms) reqId=65a70883-f84c-45a0-8ecf-4fd7fd975055
- GET http://localhost:4000/api/v1/bank-transfers -> 404 (8ms) reqId=becbef3a-e10e-46e3-bfa5-93c2a9de0786
- GET http://localhost:4000/api/v1/companies -> 200 (96ms) reqId=fe9bd8b7-b72d-4681-8e39-5c12d1e662f4
- GET http://localhost:4000/api/v1/bank-accounts?limit=200 -> 200 (90ms) reqId=ce6b1279-1911-4375-ad2f-7098e3266e38

## Console errors
- Failed to load resource: the server responded with a status of 404 (Not Found)

## Page errors
- none

## Failed requests
- none

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796592018497,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"cb88c15f-907d-4f8f-9166-919f0013e0c6","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/reports/profit-loss","status":200,"durationMs":10.85,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592018520,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"e717de39-f38c-43b4-b69f-a6b9ea9ff1db","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/reports/balances-owed","status":200,"durationMs":4.23,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592018537,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"8a6ca896-a1e1-41a5-9bd4-d7f256b1fadc","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/reports/cash-position","status":200,"durationMs":15.68,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592018540,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"80afc5b0-7146-440e-b650-0d10f0c49a44","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/dashboard","status":200,"durationMs":14.48,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592018545,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"94914f38-2f7d-454e-9590-84f82f9ee99e","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":null,"method":"GET","route":"/api/v1/companies","status":200,"durationMs":97.09,"dbMs":90.96,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592018625,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"1d989988-5871-4b29-a3d9-a12808f35a2c","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/audit","status":200,"durationMs":94.5,"dbMs":77.02,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592051517,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"65a70883-f84c-45a0-8ecf-4fd7fd975055","userId":null,"companyId":null,"method":"POST","route":"/api/v1/auth/refresh","status":200,"durationMs":553.49,"dbMs":550.59,"queryCount":8,"msg":"request completed"}`
- `{"level":30,"time":1796592051660,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"becbef3a-e10e-46e3-bfa5-93c2a9de0786","userId":null,"companyId":null,"method":"GET","route":"/api/v1/bank-transfers","status":404,"durationMs":2.04,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592051709,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"fe9bd8b7-b72d-4681-8e39-5c12d1e662f4","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":null,"method":"GET","route":"/api/v1/companies","status":304,"durationMs":71.3,"dbMs":69.43,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592051722,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"ce6b1279-1911-4375-ad2f-7098e3266e38","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/bank-accounts","status":200,"durationMs":69.67,"dbMs":66.02,"queryCount":1,"msg":"request completed"}`

## Diagnosis — failing layer: **UI component / test expectation**
