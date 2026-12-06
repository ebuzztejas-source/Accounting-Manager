# E2E failure — expenses-vouchers

- **Test:** voucher draft → approve (accountant) → pay; data_entry cannot approve
- **Failing step:** pay voucher and verify status
- **Expected:** see spec expenses-vouchers.spec.ts step "pay voucher and verify status"
- **What happened:** test ended with status failed; see logs/e2e-expenses-vouchers.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\expenses-vouchers-expenses-98860-y-data-entry-cannot-approve-chromium-retry1\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- GET http://localhost:4000/api/v1/reports/cash-position?asOf=2026-12-06 -> 200 (81ms) reqId=0b727853-6533-4efe-8f44-635c0fab4c0f
- GET http://localhost:4000/api/v1/dashboard -> 200 (82ms) reqId=4a3d9205-a571-4374-88ae-c1aa09d26803
- GET http://localhost:4000/api/v1/companies -> 200 (103ms) reqId=b201d9e6-f5b5-4aa9-b5d6-6f9e846f707d
- GET http://localhost:4000/api/v1/audit?limit=5 -> 200 (520ms) reqId=15e948c4-1c0a-46dc-be2c-5fc4427ab71b
- POST http://localhost:4000/api/v1/auth/refresh -> 200 (508ms) reqId=98e2ca96-b64e-47db-b5ab-fce441a4e37a
- GET http://localhost:4000/api/v1/accounts?limit=200 -> 200 (16ms) reqId=6b3d20a4-05cb-4201-a9be-bb27567facae
- GET http://localhost:4000/api/v1/companies -> 200 (62ms) reqId=9e23b548-d3b5-4052-9cb8-d22502c0479c
- GET http://localhost:4000/api/v1/companies/96a748c8-50c9-4be6-9cd9-27810198942c -> 200 (66ms) reqId=28e8e188-a0c7-4ec6-b9a9-7b4e013f3542
- GET http://localhost:4000/api/v1/projects?limit=50 -> 200 (67ms) reqId=f16c6a52-a195-4cf4-ae52-33746947ba29
- POST http://localhost:4000/api/v1/cash-vouchers -> 201 (369ms) reqId=67360433-a4f5-4224-9456-cf0af10a8bda

## Console errors
- none

## Page errors
- none

## Failed requests
- none

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796592119773,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"0b727853-6533-4efe-8f44-635c0fab4c0f","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/reports/cash-position","status":200,"durationMs":19.01,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592119779,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"4a3d9205-a571-4374-88ae-c1aa09d26803","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/dashboard","status":200,"durationMs":4.52,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592119798,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"b201d9e6-f5b5-4aa9-b5d6-6f9e846f707d","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":null,"method":"GET","route":"/api/v1/companies","status":200,"durationMs":73.94,"dbMs":71.94,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592119859,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"15e948c4-1c0a-46dc-be2c-5fc4427ab71b","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/audit","status":200,"durationMs":77.81,"dbMs":71.79,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592123183,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"98e2ca96-b64e-47db-b5ab-fce441a4e37a","userId":null,"companyId":null,"method":"POST","route":"/api/v1/auth/refresh","status":200,"durationMs":554.43,"dbMs":551.35,"queryCount":8,"msg":"request completed"}`
- `{"level":30,"time":1796592123364,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"6b3d20a4-05cb-4201-a9be-bb27567facae","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/accounts","status":200,"durationMs":8.41,"dbMs":0,"queryCount":0,"msg":"request completed"}`
- `{"level":30,"time":1796592123408,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"9e23b548-d3b5-4052-9cb8-d22502c0479c","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":null,"method":"GET","route":"/api/v1/companies","status":304,"durationMs":79.58,"dbMs":75.87,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592123410,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"28e8e188-a0c7-4ec6-b9a9-7b4e013f3542","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/companies/:id","status":200,"durationMs":72.42,"dbMs":69.45,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592123415,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"f16c6a52-a195-4cf4-ae52-33746947ba29","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"GET","route":"/api/v1/projects","status":200,"durationMs":68.96,"dbMs":62.34,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796592124952,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"67360433-a4f5-4224-9456-cf0af10a8bda","userId":"a611f546-bfcd-417c-8594-9599356b987f","companyId":"96a748c8-50c9-4be6-9cd9-27810198942c","method":"POST","route":"/api/v1/cash-vouchers","status":201,"durationMs":379.44,"dbMs":376.98,"queryCount":6,"msg":"request completed"}`

## Diagnosis — failing layer: **UI component / test expectation**
