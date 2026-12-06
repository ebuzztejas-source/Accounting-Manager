# E2E failure — payroll

- **Test:** employees → advance → run → approve (owner) → pay → payslip → statutory
- **Failing step:** generate payroll run via API
- **Expected:** see spec payroll.spec.ts step "generate payroll run via API"
- **What happened:** test ended with status failed; see logs/e2e-payroll.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\payroll-payroll-employees--037be-→-pay-→-payslip-→-statutory-chromium-retry1\test-failed-1.png
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
- none

## Console errors
- none

## Page errors
- none

## Failed requests
- none

## Backend log lines (matched by requestId)
- none found in Backend/logs/app.log

## Diagnosis — failing layer: **UI component (no API call reached the backend)**
