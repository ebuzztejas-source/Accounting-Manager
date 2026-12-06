# E2E failure log — I7 Playwright suite

Status legend: **FIXED** = root cause fixed and verified green (3 consecutive full-suite runs, 13/13 each).
Per-flow machine-generated reports live in `logs/e2e-failure-*.md`; per-flow event logs in `logs/e2e-*.log`.

---

## F1 — All API-backed flows failed with "UI component" symptoms (banking, expenses, audit, purchases pay, sales payments)

- **Step/test:** banking transfer/import/reconcile, expenses pay, purchases pay, sales payments — no `API` lines in flow logs; screens rendered but no requests reached the backend.
- **Expected:** real API calls (`VITE_USE_MOCK=false`).
- **Happened:** `VITE_USE_MOCK` defaults to `true` in `src/api/client.ts`; only auth/companies bypassed the mock layer.
- **Layer:** infrastructure / configuration.
- **Fix:** created `Frontend/.env.local` with `VITE_USE_MOCK="false"` + `VITE_API_BASE_URL="http://localhost:4000"`. **FIXED**

## F2 — Post-save navigation blocked by UnsavedChangesGuard

- **Step:** quotation/invoice/bill/voucher/journal/payment editors — after save+post the app stayed on the editor.
- **Expected:** navigate to detail/list after successful post.
- **Happened:** `UnsavedChangesGuard` uses react-router `useBlocker`; the guard's callback re-registers in an effect after commit, so a `navigate()` issued synchronously after `setDirty(false)` is blocked by the stale guard.
- **Layer:** UI component.
- **Request/response:** n/a (client-side routing).
- **Fix:** new `src/components/useDeferredNavigate.ts` — stores the target path in state and navigates from a `useEffect` that runs after the guard's effect re-registers. Applied to post-save/post-submit navigation in QuotationEditorPage, InvoiceEditorPage, BillEditorPage, CashVoucherEditorPage, JournalEntryEditorPage (create + reverse), PaymentReceivedFormPage, PaymentMadeFormPage, ExpenseEditorPage. **FIXED**

## F3 — Backend DB read-only under NODE_ENV=test + missing statutory rates

- **Step:** payroll run creation → 500; earlier all writes failed.
- **Layer:** database / backend configuration.
- **Fix:** `Backend/src/db.ts` adds `-c default_transaction_read_only=off` to pool options when `NODE_ENV=test`; `Backend/scripts/e2e-reset.ts` seeds `statutory_rates` (PAYE/NSSF/SDL/WCF) after each TRUNCATE. Backend run with `LOG_LEVEL=info` so `logs/app.log` carries requestIds. **FIXED**

## F4 — `POST /quotations/:id/convert` response shape mismatch

- **Step:** sales › convert quotation to invoice → `GET /api/v1/invoices/undefined -> 400` (reqId `96661dbc-d989-4247-a428-6d4ef0c5f339`).
- **Expected:** navigate to `/sales/invoices/<new id>`.
- **Happened:** backend returns `{ invoice, quotation }`; `invoiceViewToInvoice` was applied to the envelope so `inv.id` was `undefined`.
- **Layer:** contract mismatch (frontend mapper).
- **Fix:** `convertQuotationToInvoice` in `src/api/sales.ts` unwraps `data.invoice`. **FIXED**

## F5 — `GET /{quotations,invoices,bills,expenses,cash-vouchers}?status=all` → 400

- **Step:** purchases › pay bill (`GET /bills?status=all` reqId `551ad1f0-…` → 400) which cascaded into `POST /payments` 400 "At least one allocation is required" (reqId `39a88b9a-…`, queryCount=0 → route validation).
- **Layer:** contract mismatch (frontend list params vs backend enum validation; backend accepts only concrete statuses).
- **Fix:** all five `list*` functions in `src/api/{sales,purchases,expenses}.ts` omit `status` when it is `all`/unset. **FIXED**

## F6 — `POST /payments` accountId pointed at `bank_accounts.id`, backend requires GL `accounts.id`

- **Step:** payments made/received → `validatePaymentRefs` requires `accounts.type='asset'` + `subtype IN (cash,bank)`.
- **Layer:** contract mismatch.
- **Fix:** PaymentMadeFormPage/PaymentReceivedFormPage now send `bank.glAccountId` (mapped from `bank_accounts.account_id`) as `accountId`, matching what `paymentViewTo*` returns on read. **FIXED**

## F7 — Refresh-token rotation race on full page reloads (flaky session loss)

- **Step:** random mid-suite `POST /auth/refresh :: net::ERR_ABORTED` followed by `POST /auth/refresh -> 401` → session cleared → "Restoring session…" hang / login redirect.
- **Layer:** infrastructure / auth design. Refresh tokens rotate single-use server-side; `page.goto` full reloads aborted an in-flight refresh *after* the server had rotated, so the stored token was stale and the reuse-detection path revoked the whole token family.
- **Fix (frontend):** `src/auth/session.ts` now persists the access token in `sessionStorage` next to the refresh token, and `AuthContext` bootstrap prefers non-rotating `GET /auth/me`; refresh only happens when the access token is missing/expired. Suite time dropped ~8 min → ~2.5–3.6 min and three consecutive runs are green. **FIXED**
- **Note for backend (optional hardening):** the strict reuse-detection (`reused` → revoke all user tokens) means any client that loses a refresh response is permanently logged out. An Auth0-style short reuse interval (e.g. accept a just-rotated token for ≤30 s) would make this race harmless. Not required for green tests.

## F8 — Sales spec premature assertion + purchases spec missing allocation

- **Step:** sales › post invoice — assertion `/INV-|posted/i` matched before `PATCH`+`POST /post` completed; next step's navigation aborted the PATCH (`REQFAIL … ERR_ABORTED`), leaving the invoice in `draft` (`DRAFT-<uuid>`) so the payment form never listed it.
- **Step:** purchases › pay bill — spec filled amount but never clicked "Pay full", so `allocations` was empty → backend 400.
- **Layer:** test code (spec), not product.
- **Fix:** sales spec waits for the `POST /invoices/:id/post` response and asserts `status==='posted'` via API; purchases spec clicks "Pay full" to create the mandatory allocation. **FIXED**

## F9 — `permissions.spec.ts` redundant second login hit the login rate limit

- **Step:** viewer permission matrix — `loginToken()` helper performed a second `/auth/login` immediately after UI login; intermittent 429/empty `companies` → `TypeError`.
- **Layer:** test code.
- **Fix:** removed the unused `loginToken` helper and its call. **FIXED**

## F10 — vitest suite broke when `.env.local` set `VITE_USE_MOCK=false`

- **Step:** `contract.test.ts › list responses carry meta.nextCursor` → real fetch → 401 (mock layer disabled globally).
- **Layer:** test infrastructure.
- **Fix:** `vite.config.ts` `test.env.VITE_USE_MOCK='true'` default; per-file `vi.stubEnv('VITE_USE_MOCK','false')` suites still override. **FIXED** — 90/90 vitest pass (`logs/test-e2e.log`).

---

## Backend-side items (reported, not silently changed)

- `POST /payments` requires GL `accountId` (asset/cash|bank), not `bank_accounts.id` — frontend now maps `glAccountId`; if the API is ever expected to accept bank-account ids directly, that is a backend contract decision.
- Duplicate supplier bill number returns 400 VALIDATION_ERROR (spec accepts any 4xx); if a dedicated 409 CONFLICT is preferred, backend change needed.
- No `GET /bank-transfers` list or `GET /bank/reconciliations`/`GET /exports` list endpoints — frontend keeps session-local history (documented gap, not a failure).
