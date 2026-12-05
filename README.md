# Accounting Manager

Cloud-based accounting software for multi-company construction groups in Tanzania. It covers sales, purchases, expenses, bank reconciliation, payroll and financial reporting, with every transaction tagged to a company, project and site.

> **Status:** In active development. The architecture, database schema and test plan are complete; implementation is in progress.

Built by Ibrahim Shelukindo.

---

## Why this project exists

Construction groups often run several companies and many sites, but keep their books in spreadsheets and paper receipts. That makes it hard to answer simple questions: *Which site is making a profit? Who owes us money? Where is the receipt for this payment?*

TAS Accounting answers those questions in one place, in Tanzanian shillings (TZS), with VAT and payroll rules built for Tanzania.

## Features

| Area | What it does |
|---|---|
| **Multi-company** | Many companies under one login, separate books for each, switch from the header, letterhead and logo per company |
| **Sales** | Quotations, one-click conversion to VAT invoices (18%), payments received, balances owed by clients |
| **Purchases** | Supplier bills with VAT, receipt attached, supplier payments, balances owed to suppliers |
| **Expenses** | Expense entry and cash vouchers with approval, receipts and bill photos stored and searchable |
| **Ledgers** | Double-entry general ledger, manual journals, reversals, client, supplier and project ledgers, period lock |
| **Banking** | Bank accounts, transfers, CSV statement import, auto-matching, bank reconciliation report |
| **Payroll** | Employees, monthly runs, PAYE, NSSF, SDL and WCF, salary advances, payslips, statutory summary |
| **Reports** | Profit and loss (per company, project and site), balance sheet, trial balance, VAT, ageing, dashboard |
| **Export** | Excel for every list and report, PDF documents on company letterhead |
| **Control** | Complete audit log of who changed what, role-based access, daily encrypted backups |

Planned for later: TRA VFD fiscal receipts, credit notes, inventory, fixed asset depreciation.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query |
| Backend | Node.js 20, TypeScript, Fastify, Zod |
| Database | PostgreSQL (Supabase) |
| File storage | Cloudflare R2 (private bucket, signed URLs) |
| Auth | JWT access tokens, rotating refresh tokens, argon2 password hashing |
| Exports | ExcelJS, PDFKit |
| Testing | Vitest, Playwright |
| Hosting | Vercel (frontend), Node host with health checks (backend) |
| CI and backups | GitHub Actions (daily encrypted `pg_dump`) |

## Architecture

```
Browser (React, Vercel)
        |  HTTPS, REST /api/v1
        v
Stateless API (Node + Fastify) ---- LRU cache (versioned)
        |                      \
        | SQL (pooled)          \__ Job worker (Excel / PDF exports)
        v
PostgreSQL  <---- GitHub Actions: daily encrypted backup ----> Cloudflare R2
Cloudflare R2  <---- receipts uploaded directly by the browser via signed URL
```

Key design decisions:

- **PostgreSQL for money.** Accounting needs ACID transactions, so a bill and its ledger lines are saved together or not at all.
- **The database enforces the rules, not only the code.** Debits must equal credits at commit, ledger rows cannot be edited or deleted (mistakes are fixed with reversals), posting into a locked period is rejected, and changes to key tables are written to an audit log automatically.
- **Money is never a float.** `NUMERIC(18,2)` in the database and `decimal.js` in code, with consistent half-up rounding.
- **Stateless API.** No server sessions, so more instances can be added behind a load balancer later. `/health` and `/ready` endpoints are provided for health checks.
- **Company isolation.** Every query is filtered by company, and automated tests check that one company can never read another company's data.
- **Receipts go straight to storage.** The browser uploads with a short-lived signed URL, so the API never handles large files.

## Performance targets

| Operation | Target (server time) |
|---|---|
| List screens | p95 under 150 ms |
| Posting a document | under 100 ms |
| Reports on 100,000 ledger lines | under 500 ms |

These are verified by a benchmark script in the repo, which also saves `EXPLAIN ANALYZE` output for the heaviest queries.

## Quality and testing

- Every backend feature ships with automated tests: validation, permissions, cross-company access, concurrency and double-submit cases.
- A full end-to-end scenario runs the whole business story from quotation to payroll to reports and checks that the trial balance and balance sheet balance.
- Playwright tests drive the real UI for nine user flows.
- Every request carries a request ID that appears in the API response, the server log, the audit log and test failure reports, so any error can be traced to its layer in minutes.

## Project structure

```
.
├── backend/
│   ├── db/migrations/        SQL schema and migrations
│   ├── src/
│   │   ├── modules/          one folder per feature (routes, service, repo, tests)
│   │   ├── lib/              posting engine, money, storage, permissions
│   │   └── jobs/             background worker for exports
│   ├── scripts/              migrate, seed, benchmark, restore test
│   └── docs/                 standards, restore guide, payroll rates
├── frontend/
│   └── src/
│       ├── api/              typed API client (mock mode and real mode)
│       ├── features/         one folder per screen group
│       └── components/       shared UI components
└── .github/workflows/        daily backup, weekly smoke test
```

## Getting started

Requirements: Node.js 20+, a PostgreSQL database, and an S3-compatible bucket (Cloudflare R2).

```bash
# 1. Backend
cd backend
cp .env.example .env          # fill in database, JWT secrets and storage keys
npm install
npm run migrate
npm run dev

# 2. Frontend
cd ../frontend
cp .env.example .env          # set VITE_API_URL
npm install
npm run dev
```

Run the tests:

```bash
cd backend && npm test            # unit and integration tests
cd frontend && npx playwright test   # end-to-end tests
```

## Security

- Passwords hashed with argon2id, account lockout after repeated failures
- Short-lived access tokens with rotating refresh tokens
- Role-based permissions (owner, accountant, data entry, HR and payroll, viewer)
- Private storage bucket, receipts opened only through short-lived signed URLs
- Rate limiting, strict CORS allow-list, security headers
- Daily encrypted backups with a documented and tested restore procedure

## Roadmap

- [x] Requirements and scope
- [x] Database schema with integrity rules and audit trail
- [x] Backend, frontend and integration plan with test protocol
- [ ] Backend modules (auth, ledger, sales, purchases, banking, payroll, reports)
- [ ] Frontend screens and integration
- [ ] End-to-end tests and performance pass
- [ ] Deployment and monitoring
- [ ] TRA VFD receipts, credit notes

## Author

**Ibrahim Shelukindo**: Computer Science and Business Analytics student at FLAME University, building web systems, mobile apps and automation for Tanzanian businesses.

- Stack: React, TypeScript, Node.js, PostgreSQL, Supabase, Tailwind CSS


## License

Add a license here (for example MIT), or state "All rights reserved" if the code belongs to a client.
