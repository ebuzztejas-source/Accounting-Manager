# Accounting Manager — Manual Test Guide

Everything runs locally against the **real Supabase DB** (dev = test, same database).

## Start the apps

```powershell
# Terminal 1 — backend  → http://localhost:4000
cd Backend; npm run dev

# Terminal 2 — frontend → http://localhost:3000
cd Frontend; npm run dev
```

Open http://localhost:3000 — you should see the **Accounting Manager** login page.

## Login accounts (password for all: `E2eTest#2024`)

| Email | Role | Can do |
|---|---|---|
| owner@e2e.test | owner | Everything |
| accountant@e2e.test | accountant | All documents, reports, settings (not payroll approve / user admin) |
| dataentry@e2e.test | data_entry | Create documents only — cannot approve/payroll |
| hr@e2e.test | hr_payroll | Employees, advances, payroll — no ledger |
| viewer@e2e.test | viewer | Read-only dashboards/lists |

Company: **E2E Test Co** (auto-selected after login).

## How to verify each layer while testing

- **Frontend**: page renders, buttons enable/disable correctly, toasts appear.
- **Backend**: browser DevTools → Network — every call hits `localhost:4000/api/v1/...` with `Authorization` + `X-Company-Id` + `X-Request-Id` headers. Response envelope is `{ data: ... }`.
- **Database**: Supabase dashboard → Table Editor, or query directly (see "Spot-check SQL" below).
- **Logs**: `Backend/logs/app.log` — search by the `X-Request-Id` from the failed call. `LOG_LEVEL=info` must be set or request logs are silenced.
- **Debug page**: `/debug` in the app shows `window.__TAS_LOGS__` — every API call with status, duration, requestId, and `X-Cache` state.

## Feature checklist

Test as **owner** unless noted. Each row: do this → expect this.

### 1. Dashboard `/`
- Widgets load independently (PL, AR/AP, cash, chart, recent activity).
- Kill backend → one widget shows its own error + Retry; others still render.

### 2. Contacts & Projects `/contacts`, `/projects`
- Create a **client** contact and a **supplier** contact; create a project linked to the client.
- Verify: rows appear in DB tables `contacts`, `projects`.

### 3. Sales — quotation → invoice → payment `/sales/*`
- New quotation → pick client + project → add line (qty 2 × 100,000) → **Post Quotation** → confirm.
- On the quotation page click **Convert to Invoice** → lands on invoice editor.
- **Post Invoice** → confirm → status becomes *posted*, number `INV-...`.
- `/sales/payments/new` → pick client → **Pay full** on the invoice row → Post Payment.
- Invoice balance → 0. Repeat for a partial payment to see *partially_paid*.
- Invoice page → **Download PDF** → PDF opens/downloads (real `/pdf` endpoint).
- Paid invoice → **Void** is blocked.

### 4. Purchases — bill → payment `/purchases/*`
- New bill → pick supplier + project → line item → attach a receipt image → **Post Bill**.
- Create a second bill with the same supplier bill number → **rejected** (duplicate).
- `/purchases/payments/new` → pick supplier → **Pay full** → Post Payment.
- `/receipts` → the uploaded receipt is listed and searchable by bill number.

### 5. Expenses & cash vouchers `/expenses`, `/cash-vouchers`
- New expense → category + amount → save draft → **Post**.
- Cash voucher → draft → approve (as **accountant**) → pay → appears in expenses.
- As **dataentry**: approve button hidden / API returns 403.

### 6. Banking `/banking/*`
- `/banking/accounts` → bank accounts list (each maps to a GL account).
- `/banking/transfers` → **New Transfer** → from/to accounts + amount → post. Verify both GL balances move.
- `/banking/import` → upload CSV → preview shows row mapping + bad rows → fix mapping → import. Re-import same file → 0 new rows, duplicates skipped.
- Reconcile: from account page/history open a reconciliation → suggestions auto-apply → match/unmatch → adjustments → **Complete** only enables when difference = `0.00`. Try completing at non-zero → blocked. Navigating away mid-reconcile warns.

### 7. Accounting `/accounting/*`
- `/accounting/journal/new` → 2+ lines; **Post** disabled while debits ≠ credits or <2 lines. Post a balanced entry.
- Reverse the entry from its detail page (reason required).
- `/accounting/ledger` → pick account → running balance comes from API (never recomputed in browser); scroll = keyset pagination.
- `/accounting/chart-of-accounts` → account tree.

### 8. Payroll `/payroll/*` (as owner + hr@e2e.test)
- `/payroll/employees` → add employee with salary → verify in DB `employees`.
- `/payroll/advances` → create salary advance.
- `/payroll/runs` → generate run for current month → draft rows editable (overtime/deductions PATCH one row only) → **Recalculate** → **Approve** (owner only — hr sees it hidden) → **Mark Paid** (pick bank account).
- Payslip preview on a run row = API data. PAYE/NSSF/SDL/WCF shown are server-computed — never trust a hand calc; compare to `statutory_rates` table.
- `/payroll/statutory` → rates table viewer.

### 9. Reports `/reports`
- Profit & Loss, Balance Sheet, Trial Balance, VAT, Ageing, Balances Owed, Cash Position.
- Filters live in the URL (`?from=…&to=…`) — copy the URL into a new tab, same report opens.
- Trial Balance / Balance Sheet show **Balanced** badge driven by API `isBalanced`.

### 10. Exports `/exports`
- Request Excel/PDF → small file downloads directly; large → "Preparing your file" toast → job polls → auto-download.
- Failed job shows error + Retry. `/debug` shows `X-Cache: HIT` on repeat report loads.

### 11. Activity log `/audit`
- Every create/post/pay/approve above appears with the right user; click a row → diff drawer shows old → new values; entity history tab lists the record's timeline.

### 12. Backups `/backups`
- Status from `GET /backups`; **Run backup now** → status `running` → `ok`. Stale (>26 h since last success) shows a red warning.

### 13. Settings `/settings/*`
- `/settings/company` — edit company profile/TIN.
- `/settings/users` — invite/deactivate users, assign roles (owner only).
- `/settings/tax-rates`, `/settings/numbering` — VAT rate, document numbering.

### 14. Permissions spot-check
- Login as each role → sidebar hides forbidden items; typing a forbidden URL directly shows access-denied or redirects.
- Key rules: `hr_payroll` sees payroll but not ledger; `accountant` reads payroll but cannot approve; `viewer` read-only; `data_entry` cannot approve/pay.

## Cloudflare (R2 storage) check

Attachments (bill receipts, invoice PDFs inputs) and backups upload via the `STORAGE_*` env vars (R2/S3-compatible).

1. Upload a receipt on a bill → DevTools Network: `POST .../attachments` (or presigned PUT to `*.r2.cloudflarestorage.com` / your `STORAGE_ENDPOINT`) → 200/201.
2. Open the receipt in `/receipts` → file loads (signed URL works).
3. **Backups** → Run backup → check R2 bucket for the new backup object (Cloudflare dashboard → R2 → bucket).
4. If uploads fail: check `STORAGE_DRIVER`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY/SECRET_KEY`, `STORAGE_ENDPOINT` in `Backend/.env`, and CORS on the bucket if the browser PUTs directly.

## Spot-check SQL (Supabase SQL editor)

```sql
-- did my invoice post?
SELECT number, status, total, balance FROM invoices ORDER BY created_at DESC LIMIT 5;

-- journal balanced?
SELECT journal_entry_id, SUM(debit) d, SUM(credit) c
FROM journal_lines GROUP BY 1 ORDER BY 1 DESC LIMIT 5;

-- payment allocations
SELECT p.number, p.amount, pa.amount AS allocated, b.number AS bill
FROM payments p JOIN payment_allocations pa ON pa.payment_id = p.id
JOIN bills b ON b.id = pa.bill_id ORDER BY p.created_at DESC LIMIT 5;

-- payroll run status
SELECT year, month, status FROM payroll_runs ORDER BY created_at DESC LIMIT 3;

-- audit trail
SELECT created_at, user_id, entity_type, action FROM audit_logs ORDER BY created_at DESC LIMIT 10;
```

## Fresh start (wipe everything)

```powershell
cd Backend
$env:NODE_ENV="test"; npx tsx scripts/e2e-reset.ts --confirm-reset
```

This truncates all business tables and re-seeds the 5 users + company + statutory rates. **It wipes real data — same DB is used for dev and test.**

## When something breaks

1. DevTools → Network → find the red request → copy its `X-Request-Id` response header.
2. `Backend/logs/app.log` → search that requestId → see which layer failed (route / service / SQL).
3. `/debug` page in the app → last API calls with error codes.
4. Common causes: backend not running (port 4000), expired session (sign out/in), company header missing after company switch, read-only transaction (needs backend restart).
