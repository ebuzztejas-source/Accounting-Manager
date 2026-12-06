# E2E failure — sales

- **Test:** quotation → convert → invoice → payments → PDF → void blocked
- **Failing step:** partial payment via UI
- **Expected:** see spec sales.spec.ts step "partial payment via UI"
- **What happened:** test ended with status failed; see logs/e2e-sales.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\sales-sales-quotation-→-co-43c50-yments-→-PDF-→-void-blocked-chromium-retry1\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- POST http://localhost:4000/api/v1/quotations -> 201 (826ms) reqId=bebb7489-b144-4375-ba27-e4523e00bd7a
- POST http://localhost:4000/api/v1/quotations/db30027b-ce89-4311-a709-188f5e591aba/send -> 200 (429ms) reqId=8d36726b-c754-4b3e-af1f-80bef54429d1
- GET http://localhost:4000/api/v1/quotations/db30027b-ce89-4311-a709-188f5e591aba -> 200 (167ms) reqId=1425ed16-4b8f-4807-ad2d-d28f14d2ab69
- POST http://localhost:4000/api/v1/quotations/db30027b-ce89-4311-a709-188f5e591aba/convert -> 201 (1068ms) reqId=e08a7eef-8818-45e1-89ad-23c1cc362202
- GET http://localhost:4000/api/v1/invoices/81255671-044d-4945-9fab-b5087b99ed69 -> 200 (167ms) reqId=475c98da-9250-4407-9596-c26ce8fc8d10
- POST http://localhost:4000/api/v1/auth/refresh -> 200 (365ms) reqId=da5c4dd8-1dc8-4b53-ae56-f06dfcfcb058
- GET http://localhost:4000/api/v1/companies -> 200 (78ms) reqId=5e0cfc67-b423-4d7c-9abb-91e4baafbe67
- GET http://localhost:4000/api/v1/contacts?type=client&q=&limit=100 -> 200 (76ms) reqId=be720ee0-d420-4a03-92e5-b39041b9735c
- GET http://localhost:4000/api/v1/bank-accounts?limit=200 -> 200 (114ms) reqId=72250295-6e99-4ad9-9d51-c141ed36276d
- GET http://localhost:4000/api/v1/invoices?&q=&limit=100 -> 200 (88ms) reqId=ca6c09a4-7bd8-456a-be2d-747bb6cb2030

## Console errors
- none

## Page errors
- none

## Failed requests
- PATCH http://localhost:4000/api/v1/invoices/81255671-044d-4945-9fab-b5087b99ed69 :: net::ERR_ABORTED

## Backend log lines (matched by requestId)
- `{"level":30,"time":1796594448435,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"bebb7489-b144-4375-ba27-e4523e00bd7a","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"POST","route":"/api/v1/quotations","status":201,"durationMs":828.39,"dbMs":824.75,"queryCount":12,"msg":"request completed"}`
- `{"level":30,"time":1796594448871,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"8d36726b-c754-4b3e-af1f-80bef54429d1","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"POST","route":"/api/v1/quotations/:id/send","status":200,"durationMs":417.31,"dbMs":411.4,"queryCount":6,"msg":"request completed"}`
- `{"level":30,"time":1796594449382,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"1425ed16-4b8f-4807-ad2d-d28f14d2ab69","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"GET","route":"/api/v1/quotations/:id","status":200,"durationMs":143.45,"dbMs":141.64,"queryCount":2,"msg":"request completed"}`
- `{"level":30,"time":1796594450680,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"e08a7eef-8818-45e1-89ad-23c1cc362202","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"POST","route":"/api/v1/quotations/:id/convert","status":201,"durationMs":1069.22,"dbMs":1063.45,"queryCount":16,"msg":"request completed"}`
- `{"level":30,"time":1796594451085,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"475c98da-9250-4407-9596-c26ce8fc8d10","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"GET","route":"/api/v1/invoices/:id","status":200,"durationMs":158.94,"dbMs":154.71,"queryCount":2,"msg":"request completed"}`
- `{"level":30,"time":1796594453707,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"da5c4dd8-1dc8-4b53-ae56-f06dfcfcb058","userId":null,"companyId":null,"method":"POST","route":"/api/v1/auth/refresh","status":200,"durationMs":517.41,"dbMs":514.82,"queryCount":8,"msg":"request completed"}`
- `{"level":30,"time":1796594453993,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"5e0cfc67-b423-4d7c-9abb-91e4baafbe67","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":null,"method":"GET","route":"/api/v1/companies","status":304,"durationMs":72.03,"dbMs":70.09,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796594453998,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"be720ee0-d420-4a03-92e5-b39041b9735c","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"GET","route":"/api/v1/contacts","status":304,"durationMs":72.28,"dbMs":69.16,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796594454017,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"72250295-6e99-4ad9-9d51-c141ed36276d","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"GET","route":"/api/v1/bank-accounts","status":200,"durationMs":72.79,"dbMs":70.47,"queryCount":1,"msg":"request completed"}`
- `{"level":30,"time":1796594454858,"pid":21984,"hostname":"DESKTOP-MHCSRLU","requestId":"ca6c09a4-7bd8-456a-be2d-747bb6cb2030","userId":"2d975cf8-cd8b-40e9-844b-ef9353527bc5","companyId":"90caf7e1-5303-42ae-b074-5b826a3a005d","method":"GET","route":"/api/v1/invoices","status":200,"durationMs":78.47,"dbMs":74.6,"queryCount":1,"msg":"request completed"}`

## Diagnosis — failing layer: **UI component / test expectation**
