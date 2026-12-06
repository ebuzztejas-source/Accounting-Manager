# failure-contract.md

## 1. `paymentsMade[0] failed contract: expected string, received undefined at clientId` — FIXED
- **Test:** `contract: mock entity shapes > paymentsMade`
- **Expected:** PaymentMade rows carry `supplierId`/`supplierName` (per `types.ts`).
- **What happened:** the Zod schema under test wrongly required `clientId`/`clientName` on
  `PaymentMade` (schema authoring bug — `paymentBase` included client fields and was spread
  into both payment types).
- **Layer:** test/contract (schema definition), not UI/API/mock data.
- **Fix:** split `paymentBase` — `paymentReceived` gets `clientId`/`clientName`,
  `paymentMade` gets `supplierId`/`supplierName`. Re-run: pass.

## 2. `money fields are strings, never numbers` — 6 offenders — FIXED
- **Test:** `contract: mock entity shapes > money fields are strings`
- **Offenders:** `companies[].numbering.{expenseNext,paymentNext,defaultPaymentTermsDays}`.
- **Diagnosis:** false positives — numbering sequence counters and payment-terms days are
  legitimately numeric, not money. The key-name heuristic matched `*Next`/`*Days`.
- **Layer:** test/contract (heuristic), not data.
- **Fix:** added NON_MONEY exclusions (`Next$`, `TermsDays$`, `progress`, `sizeBytes`,
  `lineNo`, `quantity`). Re-run: pass.

## 3. `@testing-library/react` render failure — FIXED
- **Symptom:** `Cannot find module '@testing-library/dom'`.
- **Layer:** infrastructure (missing peer dev-dependency).
- **Fix:** `npm i -D @testing-library/dom`. Re-run: 34/34 pass.
