# E2E failure — audit

- **Test:** actions appear in activity log with the right user
- **Failing step:** audit UI lists recent activity
- **Expected:** see spec audit.spec.ts step "audit UI lists recent activity"
- **What happened:** test ended with status failed; see logs/e2e-audit.log for the full event stream.

## Artifacts
- screenshot: D:\PROJ\CRM\AccountingManager\Frontend\logs\e2e-artifacts\audit-audit-actions-appear-63516-ity-log-with-the-right-user-chromium-retry1\test-failed-1.png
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
