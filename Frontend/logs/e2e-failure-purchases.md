# E2E failure — purchases

- **Test:** supplier → bill with receipt → duplicate blocked → pay → library
- **Failing step:** setup
- **Expected:** see spec purchases.spec.ts step "setup"
- **What happened:** test ended with status failed; see logs/e2e-purchases.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\purchases-purchases-suppli-cb2da-ate-blocked-→-pay-→-library-chromium-retry1\test-failed-1.png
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
