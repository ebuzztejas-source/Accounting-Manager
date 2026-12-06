# Contract diff — frontend `src/api/types.ts` (mock contract) vs backend OpenAPI/serializers

Source of truth: **backend** (`Backend/src/modules/*/*.service.ts` `*View` interfaces + controllers).
Backend OpenAPI (`src/api/openapi.json`, 120 paths) was fetched live from the running Express app.

## 0. Generator note

`openapi-typescript` cannot run here: the project uses TypeScript 7 (native compiler, no JS API)
while openapi-typescript requires the TS5 compiler API. `scripts/generate-api-types.mjs` is a
purpose-built generator emitting `src/api/generated.ts` (path → method → params/requestBody/responses).
Because the backend OpenAPI describes bodies with **generic object schemas**, generated payloads are
`unknown`; entity shapes remain in `types.ts` as frontend view-models (see BCR-1 below).

## 1. Envelope / cross-cutting diffs (FIXED in frontend)

| Entity | Field | Frontend said | Backend says | Decision |
|---|---|---|---|---|
| ApiResponse.meta | `hasMore`, `total`, `cursor`, `requestId` | all present, required | only `nextCursor` (lists), `warnings` (writes), `{}` (details); **no requestId** | FIXED — `PaginationMeta` is now `{ nextCursor?: string\|null; [k]: unknown }`; the 4 list pages derive `hasMore` from `nextCursor` and no longer read `meta.total` |
| ApiErrorPayload.error | `layer` | union `'validation'\|'auth'\|'domain'\|'network'\|'server'` | free-form string: `route/validation`, `auth`, `repository/SQL`, `database trigger/constraint`, `infrastructure`, `application` | FIXED — widened to `string` |
| ApiErrorPayload.error | `requestId` | `string` | `string \| null` | FIXED |
| ApiErrorPayload.error | `details` | `Record<string,string>` | arbitrary JSON (`unknown`) | FIXED — widened to `unknown` |
| Success meta | `requestId` | inside `meta` | **not present**; requestId is in `X-Request-Id` header + error body | FIXED — removed from meta; client still generates its own `req_*` id for `__TAS_LOGS__` |
| GET /search | `meta` | required by `ApiResponse` | **omitted entirely** (`{ data }` only) | OPEN — `meta` should be optional in `ApiResponse`, or backend should emit `meta:{}`. See BCR-2 |
| Permissions | names/roles | missing `view_reports`, `reports.export`; invented `reports.view` | `view_reports` (owner,accountant,data_entry,hr_payroll), `reports.export` (owner,accountant,hr_payroll); all other names match | FIXED — `permissions.ts` aligned to `Backend/src/lib/permissions.ts` exactly (20 permissions) |
| Money fields | type | `string` | `::text` cast → `string` | MATCH — money is a string everywhere |
| Date fields | type | `string` (ISO or YYYY-MM-DD) | `date::text` → `YYYY-MM-DD`; timestamps `Date` → ISO string | MATCH (format consistent) |

## 2. Entity-level diffs (backend = source of truth; NOT yet applied — see BCR-1)

The backend returns **flat DB view rows**; the frontend types describe a richer UI view-model
(client/supplier split, attachments, timeline, balances, notes arrays). Every entity below diverges:

| Entity | Field | Frontend says | Backend says |
|---|---|---|---|
| Contact | `type` values | `client\|supplier\|both` | same set ✅ |
| Contact | `tin`,`vrn`,`phone`,`email`,`address` | `string` (required) | `string \| null` |
| Contact | `balance`, `creditLimit` | `Money` | **absent** (computed via `/contacts/:id/summary`) |
| Contact | `notes` | `ContactNote[]` | `string \| null` (free text) |
| Contact | extra | — | `contactPerson`, `paymentTermsDays`, `isActive`, `createdAt`, `updatedAt` |
| Project | `clientId` | required `string` | `string \| null` |
| Project | `budget` | `Money` | `budgetAmount: string \| null` |
| Project | `income`,`expenses` | `Money` | **absent** (via `/projects/:id/summary`) |
| Project | `status` | `active\|completed\|planning` | `active\|on_hold\|completed\|cancelled` |
| Project | `sites` | embedded `Site[]` | separate `/projects/:id/sites` + `/sites/:id` endpoints |
| Site | `status` | `active\|completed\|on_hold` | `isActive: boolean` |
| Quotation/Invoice/Bill | client fields | `clientId`,`clientName`,`projectName`,`siteName` | `contactId`,`contactName`; `projectId`/`siteId` only (names via joins not selected) |
| Quotation/Invoice/Bill | totals | `subtotal`,`vatTotal`,`total`,`paidAmount`,`balanceDue` | `subtotal`,`taxTotal`,`total`,`amountPaid`,`balance` |
| Invoice | dates | `issueDate`,`dueDate` | same ✅ |
| Invoice | `status` | `draft\|posted\|partially_paid\|paid\|overdue\|void` | `draft\|posted\|partially_paid\|paid\|void` (no `overdue` — derived) |
| Invoice/Quotation/Bill | lines | `lineItems: LineItem[]` (`qty`,`unitPrice`,`vatRate`,`vatAmount`) | `items?: *ItemView[]` (`quantity`,`unitPrice`,`taxRate`,`lineTax`, `lineNo`, account codes) |
| Invoice/Quotation/Bill | `attachments`, `timeline`, `currency` extras | present | **absent** (attachments via `/attachments?entityType=&entityId=`) |
| Payment (received & made) | shape | two types `PaymentReceived`/`PaymentMade` | **one** `PaymentView` with `direction: 'received'\|'paid'`, `contactId`, `accountId`, `paymentDate`, `method: cash\|bank\|mobile_money\|cheque` (frontend says `bank_transfer` not `bank`), `allocations[].invoiceId\|billId` |
| Bill | supplier fields | `supplierId`,`supplierName`,`supplierBillNumber` | `contactId`,`contactName`,`supplierBillNo` |
| Bill | dates | `issueDate` | `billDate` |
| Expense | shape | rich (`supplierId`,`accountId`,`paidFromAccountId`,`receiptAttachment`,`approvedBy`…) | flat `ExpenseView`: `expenseDate`,`payeeContactId`,`payeeName`,`expenseAccountId`,`paidFromAccountId`,`taxAmount`,`method`,`status: draft\|posted\|void` — **no approval flow, no attachments inline** |
| CashVoucher | shape | `number`,`payeeName`,`accountId`,`preparedBy`,`receiptAttachment` | `voucherNo`,`voucherDate`,`payeeName`,`purpose`,`amount`,`projectName`,`siteName`,`approvedBy/At`,`expenseId` — **no account/preparedBy/attachment inline** |
| Attachment | shape | `previewUrl`,`uploadedAt`,`documentType`… | `AttachmentView`: `entityType`,`entityId`,`fileName`,`mimeType`,`sizeBytes`(**string**),`checksum`,`createdAt`; uploads are presigned-PUT then confirm — **no previewUrl** |
| BankAccount | shape | `name`,`glAccountId`,`ledgerBalance`,`statementBalance`,`lastReconciledDate` | `BankAccountView`: `accountId` (GL FK), `accountName` (bank label), `accountNumber`, `accountCode`, `isActive` — **no balances inline** |
| BankStatementLine | shape | `date`,`cleared`,`matchedLedgerTxId`,`confidence` | `StatementLineView`: `txnDate`,`status`,`matchedJournalLineId`,`matchedEntryNo` — CSV import is statement-based (`statementId`), not per-line cleared flags |
| Reconciliation | shape | session with embedded `statementLines[]`+`ledgerTransactions[]`,`openingClearedBalance`,`statementEndingBalance` | `ReconciliationView`: `asOfDate`,`statementBalance`,`bookBalance`,`difference`,`status` — item matching via `/reconciliation/:id/items` |
| Employee | shape | `roleTitle`,`housingAllowance`,`transportAllowance`,`payItems[]`,`active` | `EmployeeView`: `jobTitle`,`employmentType`,`nidaNo`,`hireDate`,`terminationDate`,`basicSalary`,`isActive` — **no allowances/payItems inline** (pay items via sub-resource) |
| PayrollRun | shape | `periodLabel`,`periodStart/End`,`lines[]`,`totalGross`,`totalNet`,`totalSdl`,`totalWcf`… | `PayrollRunView`: `periodYear`,`periodMonth`,`payDate`,`grossTotal`,`payeTotal`,`nssfEmployeeTotal`,`nssfEmployerTotal`,`sdlTotal`,`wcfTotal`,`advanceRecovered`,`netTotal`,`itemCount` — lines via detail endpoint |
| PayrollLine | shape | per-employee computed line | `PayrollItemView` (different field names — verify during integration) |
| Account | shape | `subType`,`balance`,`active`,`system` | `subtype`,`isSystem`,`isActive`,`parentId`,`systemKey`,`description` — **no balance inline** (via `/accounts/:id/balance`) |
| JournalEntry | shape | `reference`,`memo`,`lines[]` (`accountCode`,`debit`,`credit`) | verify `ledger` module view — likely `entryNo`/`narration` style; flag for integration pass |
| AuditLogEntry | shape | `timestamp`,`recordType`,`recordId`,`recordLabel`,`action` enum,`summary`,`changes[]` | `AuditEntryView`: `createdAt`,`entityType`,`entityId`,`recordLabel`,`action` (free string),`oldValues`,`newValues`,`changes: AuditChange[]`,`requestId`,`ip` |
| BackupRun | shape | `timestamp`,`type: automated\|manual`,`status: ok\|stale\|failing`,`sizeMb` | `BackupRunView`: `startedAt`,`kind: scheduled\|manual`,`status: running\|success\|failed`,`sizeMb`,`durationSec`,`checksum`,`notes` |
| ExportJob | shape | `title`,`format`,`reportType`,`progress`,`fileSize` | job-shaped `{ jobId, status }` / `{ downloadUrl, fileName }` — async queue model |
| Dashboard | shape | rich `DashboardSummary` | `reports.controller` returns per-report `{data, meta:{}}`; dashboard endpoint shape to verify at integration |
| Users/settings/tax-rates | shape | `UserProfile.lastLogin`, `NumberingSettings`, `TaxRate.rate` | flat view rows; verify field names at integration |

## 3. Backend change requests

### BCR-1 — Publish real OpenAPI component schemas (blocks typed client generation)
Paste into Antigravity (backend):

> In `Backend/src/openapi.ts`, `buildOpenApiSpec` currently emits `{ type: 'object', additionalProperties: true }`
> for every request/response body, so `openapi-typescript`-style generators produce `unknown` payloads.
> Add per-route request/response JSON schemas (hand-written or derived from the `*View` interfaces and
> body parsers in each `*.service.ts`), exposed via `components.schemas`, and reference them with
> `$ref` in each operation. Cover at minimum: contacts, projects, sites, quotations, invoices,
> payments, bills, expenses, cash-vouchers, attachments, bank-accounts, banking statements,
> reconciliation, employees, advances, payroll, accounts, journal-entries, ledger, reports,
> dashboard, audit, backups, exports, users, companies, settings, tax-rates, search, auth.
> Also emit `meta: {}` on `GET /search` (it currently returns `{ data }` with no `meta`) and add
> query parameters (`status`, `search`, `cursor`, `limit`, `from`, `to`, `direction`, `year`, …)
> to each GET operation — they are currently undocumented.

### BCR-2 — Decide the entity contract direction
The frontend view-models assume embedded children (lineItems, attachments, timeline, sites,
payItems, notes[]) and computed fields (balance, creditLimit, income/expenses) that the backend
flat views do not return. Either:
(a) backend adds DTO serializers composing those fields (preferred — keeps UI unchanged), or
(b) frontend adopts the flat views and fetches children via sub-resources (larger frontend rewrite).
Until decided, `types.ts` entity interfaces remain the frontend contract and `contract-diff.md`
section 2 is the authoritative gap list.

## 4. What was changed in the frontend (this pass)

- `src/api/openapi.json` — fetched live from the backend (`GET /openapi.json`, 120 paths).
- `src/api/generated.ts` — generated path/operation types (`npm run api:types`; `api:check` fails on drift).
- `src/api/types.ts` — re-exports generated types; envelope (`PaginationMeta`, `ApiResponse`,
  `ApiErrorPayload`) aligned to the real backend contract.
- `src/api/client.ts` — mock path no longer fabricates `hasMore`/`total`/`cursor`/`requestId` in meta.
- `src/components/ErrorBanner.tsx` — handles `requestId: string | null`.
- 4 list pages (invoices, quotations, bills, expenses) — `hasMore` derived from `nextCursor`;
  `totalCount` prop removed (backend provides no total).
- Mock layer (`src/api/mock/*`) — unchanged entity shapes (still the frontend view-model contract);
  compiles cleanly against the new envelope types.
