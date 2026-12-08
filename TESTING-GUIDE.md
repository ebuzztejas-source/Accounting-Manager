# Accounting Manager — Simple Testing Guide

A step-by-step lifecycle. **Each step needs the one before it** — follow the order.
Test everything logged in as **owner@e2e.test** / `E2eTest#2024`.

---

## Start the apps

```powershell
# Terminal 1 — backend  → http://localhost:4000
cd Backend; npm run dev

# Terminal 2 — frontend → http://localhost:3000
cd Frontend; npm run dev
```

Open http://localhost:3000 and log in.

---

# THE MONEY LIFECYCLE (follow in order)

Think of it like real business: **you quote a client → you invoice them → they pay you →
you pay your suppliers → the bank statement arrives → you match it all → reports prove it.**

---

## STEP 1 — Create a Client (who owes you money)

**Where:** Contacts (sidebar) → New Contact → type **Client**

- Fill name, TIN, phone → Save
- **You now have:** a client you can invoice

## STEP 2 — Create a Project (the work you're billing for)

**Where:** Projects → New Project

- Pick the **client** from Step 1 → name it (e.g. "Mwanza Build") → Save
- **You now have:** a project that invoices/bills can attach to

## STEP 3 — Create a Supplier (who you owe money)

**Where:** Contacts → New Contact → type **Supplier**

- Fill name, TIN → Save
- **You now have:** a supplier you can receive bills from

> Tip: create contacts/projects before documents — every document asks for them.

---

## MONEY IN — Sales side

## STEP 4 — Quotation (optional, but good practice)

**Where:** Sales → Quotations → New Quotation

- Client + project from Steps 1–2, add line items (e.g. qty 2 × 100,000)
- **Post Quotation** → status becomes `posted`
- **Rule:** only a *posted* quotation can become an invoice

## STEP 5 — Invoice (the bill YOU send to the client)

**Where:** Sales → Invoices → New Invoice

- Client + project, copy/add lines, issue date, due date
- **Post Invoice** → status `posted`, appears in Receivables
- **Rule:** an invoice must be `posted` before it can receive payment

## STEP 6 — Payment Received (client pays you) ⭐ your goal

**Where:** Sales → Payments Received → New Payment

1. Pick the **client** → their **open (posted, unpaid) invoices** load automatically
2. Pick **Paid Into Account** → choose a bank account (e.g. Main Bank Account)
3. Enter **Amount Received**
4. Allocate to the invoice (or click **Pay full**)
5. **Post Payment** → invoice status → `paid` / `partially_paid`

**What happened behind the scenes:**
- Money lands in the bank account's ledger (Dr Bank / Cr Accounts Receivable)
- The invoice is marked paid
- **This is the transaction that will show up in bank reconciliation later**

> ⚠️ Same rule as bills: **draft invoices can't be paid.** Post first.

---

## MONEY OUT — Purchases side

## STEP 7 — Supplier Bill (the bill supplier sends YOU)

**Where:** Purchases → Bills → New Bill

- Supplier (Step 3) + project, add lines, **upload the EFD receipt** (required)
- Two buttons: **Save Draft** (safe, not payable) or **Post Bill** (goes live)
- **Post Bill** → status `posted`, appears in Payables

> ⚠️ You hit this before: a *draft* bill shows "No open unpaid bills" on the payment page.
> **Always Post the bill before paying it.**

## STEP 8 — Payment Made (you pay the supplier)

**Where:** Purchases → Payments Made → New Payment

1. Pick the **supplier** → their open bills load
2. **Paid From Account** → bank/cash account
3. Amount + allocate to bill(s) → **Post Payment**
4. Bill status → `paid` / `partially_paid`

---

## STEP 9 — Expense / Cash Voucher (small spending, no bill)

**Where:** Expenses → New Expense (or Cash Vouchers)

- Pick payee, expense account (e.g. 6100 Rent), project, amount
- **Paid From** → bank or cash account
- Draft → **Approve** → **Pay** to post it to the ledger

---

## STEP 10 — Cash Withdrawal Register (site cash from the bank)

**Where:** Cash Register (sidebar)

For days when you withdraw cash from the bank and hand it out to sites:

1. **Register tab** — set the date, then fill rows: approval date, site name,
   approved by, time, details, amount. Tick the rows actually paid out.
   Add **cash received** lines (e.g. petty cash handed back) — they reduce
   the **NET TO WITHDRAW FROM BANK** figure at the bottom.
2. **Save day** — stores the whole day on the server (also auto-saved in the
   browser as a draft while you type).
3. **Daily Cash Flow tab** — enter the **opening cash balance**, check the
   cash-in/cash-out math, and see the **closing cash balance**. Cash out is
   grouped by site automatically; you can count only ticked rows.
4. **Post withdrawal** (Cash Flow tab) — pick the bank account and press
   **Post withdrawal**: creates a real bank transfer Bank → Cash on Hand
   for the net amount, so it shows up in the ledger and reconciliation.
5. **Saved Days tab** — every saved day with entries / withdrawn / cash in /
   out / closing. Filter by date range, **Open** a day to edit it, **Delete**
   it, or export a period **CSV report**.
6. **Excel (CSV)** buttons export the register and cash flow for printing
   or sharing.

> The register is an operational cash log — it does NOT create expenses or
> bills by itself. Record site spending through Expenses (Step 9) as usual;
> the register tracks the physical cash hand-outs.

---

## STEP 11 — Bank Accounts & Transfers

**Where:** Banking → Accounts

- **New Account** button adds bank/cash accounts (e.g. Petty Cash, second bank)
- **Transfers** moves money between them — creates real ledger entries both sides
- Every account here = one row in `bank_accounts`, linked to a ledger account

---

## STEP 12 — Import Bank Statement ⭐

**Where:** Banking → Import Statement

1. Pick the **bank account** the statement belongs to
2. Upload the bank's **CSV** (or "Load sample CRDB CSV" to test)
3. Preview → confirm import → statement lines are stored

- The statement's **end date** becomes the reconciliation "as of" date
- **Rule:** statement lines only match ledger entries **on/before that date**

---

## STEP 13 — Bank Reconciliation ⭐ the finale

**Where:** Banking → Accounts → **Reconcile** (or Import statement on the card)

The screen has two columns:

- **Left — Bank Statement Lines:** what the bank says happened
- **Right — Ledger Transactions:** what YOUR books say happened

### To reconcile:

1. **Match** — click one line on each side → **Match Selected**
   (or accept the green "NN% suggested" matches)
2. **Difference** card must reach **TSh 0.00**:
   - Unmatched statement line? → find its ledger twin and match
   - Bank charge never booked? → **Add Adjustment** (posts a real journal entry)
3. **Complete Reconciliation** unlocks only at 0.00 difference
4. Done → session locked, account shows "Last reconciled" date

> ⚠️ **The right column only shows ledger entries dated on/before the
> statement end date.** If it's empty: either the account has no activity,
> or your transactions are dated *after* the statement period. Import a
> statement covering your transaction dates.

---

## STEP 14 — Company Documents vault (title deeds, valuations, etc.)

**Where:** Documents (sidebar, next to Receipts)

1. Pick a **category** — Title Deed, Valuation Report, Tax Certificate,
   Contract / Agreement, Business License, Insurance, Other
2. Choose the **file** (PDF or image scan, max 10 MB) → **Upload**
3. The vault lists everything: search by name, filter by category,
   **Download** or **Delete** any document

> This is separate from **Receipts** — Receipts holds scanned invoices/
> bills/expenses attached to transactions. Documents holds company-level
> records that aren't tied to any transaction.

---

## STEP 15 — Check the reports & dashboard

**Where:** Dashboard (home) and Reports

- **Dashboard KPI cards** now include **Total assets**, **Total liabilities**,
  and **Total equity** — a one-glance version of the Balance Sheet
- **Reports → Balance Sheet** — the full statement (same numbers, with
  every account listed)
- **Profit & Loss** — did you make money?
- **Trial Balance** — debits = credits (sanity check)
- **Ageing reports** — who owes you / who you owe

Every document you posted in Steps 4–9 flows into these automatically.

---

# Quick reference — what depends on what

```
Client ──→ Quotation ──→ Invoice ──→ Payment Received ──→ Bank Account
Supplier ──→ Bill ──→ Payment Made ──→ Bank Account
                          │
Project ──────────────────┤ (attach to any document)
Bank Account ──→ Statement Import ──→ Reconciliation
                                          │
                                    All reports
```

| To do this | You first need |
|---|---|
| Invoice / Quotation | Client + Project |
| Bill / Payment Made | Supplier (+ posted bill to pay) |
| Payment Received | Client + posted invoice |
| Expense payment | Bank/cash account |
| Reconciliation | Bank account + imported statement + ledger entries in period |
| Store a title deed / valuation | Documents page → pick category → upload |
| Withdraw cash for sites | Cash Register → fill day → Post withdrawal (needs a bank account + Cash on Hand ledger account) |

---

# If something fails

- **DevTools → Network**: find the red call → note the `X-Request-Id`
- **`Backend/logs/app.log`**: search that requestId for the real error
- **`/debug` page** in the app: shows every API call + status
- Common causes: draft not posted · duplicate bill number · limit > 100 ·
  missing receipt on bill · statement period older than your transactions
