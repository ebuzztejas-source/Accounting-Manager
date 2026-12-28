 <div align="center">

# Accounting Manager

**A multi-company financial management and accounting platform designed for construction businesses in Tanzania, bringing sales, procurement, expenses, banking, payroll and financial reporting into one integrated system.**

[Live Application](https://accounting-manager-seven.vercel.app/) · [GitHub Repository](https://github.com/ebuzztejas-source/Accounting-Manager)

[React](https://img.shields.io/badge/React_19-61DAFB?logo=react&logoColor=black) [TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) [Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white) [Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?logo=tailwindcss&logoColor=white) [Node.js](https://img.shields.io/badge/Node.js_20-339933?logo=nodedotjs&logoColor=white) [Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white) [PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white) [Supabase](https://img.shields.io/badge/Supabase-3ECF8E?logo=supabase&logoColor=white) [Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-F38020?logo=cloudflare&logoColor=white) [Vercel](https://img.shields.io/badge/Vercel-000000?logo=vercel&logoColor=white)

</div>

---

## 1. Overview

Construction businesses operating across multiple companies, projects and sites often manage financial records using disconnected spreadsheets and manual processes. This creates difficulties in tracking transactions, reconciling accounts, monitoring project profitability and maintaining accurate financial records.

**Accounting Manager** is a centralized accounting and financial management platform designed to address these challenges.

The system provides a unified environment for managing business transactions, maintaining double-entry accounting records, processing payroll, reconciling bank statements and generating financial reports.

It is designed around multi-company operations, with financial transactions associated with individual companies, projects and sites.

The platform uses a React frontend, a REST API, PostgreSQL for transactional data and Cloudflare R2 for private document storage.

> **Project status:** Active development. The architecture, database schema and testing strategy are documented, with implementation progressing across the platform modules.

## 2. Features

### Financial Management

- Multi-company management with independent financial records.
- Company-specific branding, logos and document letterheads.
- Project and site-level transaction tracking.
- Centralized financial dashboard.

### Sales and Receivables

- Customer and contact management.
- Quotation creation and management.
- Conversion of quotations into VAT invoices.
- Payment recording and outstanding balance tracking.
- VAT calculation based on the Tanzanian 18% standard rate.

### Procurement and Payables

- Supplier and vendor management.
- Purchase bill recording.
- Supplier payment tracking.
- Receipt and supporting document attachments.
- Outstanding supplier balance monitoring.

### Expenses and Cash Management

- Business expense recording.
- Cash voucher generation and approval workflows.
- Receipt attachment and retrieval.
- Expense categorization and reporting.

### Accounting and General Ledger

- Double-entry general ledger.
- Manual journal entries.
- Journal reversals for correcting posted transactions.
- Customer, supplier and project ledgers.
- Accounting period locking.
- Financial transaction traceability.

### Banking and Reconciliation

- Multiple bank account management.
- Internal bank transfers.
- CSV bank statement imports.
- Automated transaction matching.
- Bank reconciliation reporting.

### Payroll and Human Resources

- Employee records.
- Monthly payroll processing.
- PAYE, NSSF, SDL and WCF calculations.
- Salary advances.
- Payslip generation.
- Statutory payroll summaries.

### Reporting and Analytics

- Profit and loss statements.
- Balance sheets.
- Trial balance reports.
- VAT reports.
- Receivables and payables ageing.
- Company, project and site-level profitability reports.
- Excel exports and PDF financial documents.

### Administration and Security

- Role-based access control.
- Multi-company data separation.
- Audit logging.
- Encrypted database backups.
- Private document storage with signed access URLs.

**Planned extensions:** TRA VFD fiscal receipts, credit notes, inventory management and fixed asset depreciation.

## 3. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| UI and Styling | Tailwind CSS 4, Lucide React, Motion |
| Routing | React Router 7 |
| Data Management | TanStack Query |
| Form Validation | React Hook Form, Zod |
| Backend | Node.js 20, Express, TypeScript |
| Database | PostgreSQL, Supabase |
| Database Driver | node-postgres (`pg`) |
| Authentication | JWT, JOSE, Argon2 |
| File Storage | Cloudflare R2, AWS S3 SDK |
| Financial Calculations | Decimal.js |
| Document Generation | ExcelJS, PDFKit |
| API Documentation | OpenAPI 3.0, Swagger UI |
| Logging | Pino |
| Caching | LRU Cache |
| Testing | Vitest, Playwright |
| Hosting | Vercel frontend, Node.js backend hosting |
| CI and Backups | GitHub Actions |

## 4. System Architecture

The platform follows a client-server architecture with a stateless backend API, centralized relational database and external object storage.

```text
                   CLIENT LAYER
              ┌─────────────────────┐
              │   React Application │
              │   TypeScript + Vite │
              │   TanStack Query    │
              └──────────┬──────────┘
                         │
                      HTTPS
                    REST API
                    /api/v1
                         │
                         ▼
                APPLICATION LAYER
              ┌─────────────────────┐
              │   Express REST API  │
              │                     │
              │ Authentication      │
              │ Authorization       │
              │ Validation          │
              │ Business Logic      │
              │ Financial Services  │
              └──────────┬──────────┘
                         │
              ┌──────────┼───────────┐
              │          │           │
              ▼          ▼           ▼
         PostgreSQL   Cloudflare   Background
         (Supabase)      R2        Export Worker
              │                      │
              │                 Excel / PDF
              │
              ▼
        Financial Records
        Audit Logs
        Company Data
```

### Core Architectural Decisions

**1. Relational database for financial integrity**

PostgreSQL provides ACID transactions and relational constraints. Financial documents and their corresponding ledger entries must be committed consistently.

**2. Double-entry accounting**

Every posted financial transaction follows double-entry principles, ensuring total debits equal total credits.

Database-level integrity rules prevent invalid ledger postings. Posted ledger records are protected against direct modification, with reversals used for corrections.

**3. Multi-company data isolation**

Financial records are associated with their respective companies. Company-scoped access ensures that users cannot access financial records belonging to another company without authorization.

**4. Decimal-based financial calculations**

Financial amounts use PostgreSQL `NUMERIC(18,2)` and Decimal.js to avoid floating-point precision errors in accounting operations.

**5. Stateless API architecture**

The API does not depend on server-side user sessions. This supports horizontal scaling by allowing multiple API instances to serve requests independently.

**6. Asynchronous document processing**

A background worker handles export jobs, separating document generation from normal request processing.

**7. Direct-to-storage uploads**

The browser uploads documents to private object storage using short-lived signed URLs. This reduces API bandwidth usage and avoids routing large file uploads through the application server.

## 5. Database Design

PostgreSQL serves as the primary transactional data store.

The database is designed around financial consistency, company-level isolation, transaction traceability and accounting integrity.

### Main Data Domains

| Domain | Responsibilities |
|---|---|
| Companies | Company information and independent financial operations |
| Users and Roles | User identity and permission management |
| Projects and Sites | Operational and financial grouping |
| Customers | Customer records and receivables |
| Suppliers | Supplier records and payables |
| Quotations | Sales quotations and conversion workflows |
| Invoices | Customer billing and VAT |
| Payments | Incoming and outgoing payment records |
| Bills | Supplier purchases and liabilities |
| Expenses | Business expenses and supporting records |
| Journals | Double-entry accounting transactions |
| General Ledger | Financial posting and account balances |
| Banking | Bank accounts, transfers and reconciliation |
| Employees | Employee information and payroll records |
| Payroll | Salary processing and statutory deductions |
| Audit Logs | Tracking important system changes |

### Financial Integrity Rules

- Every posted journal must maintain debit-credit equality.
- Financial amounts use fixed-precision decimal representations.
- Posted ledger entries cannot be directly edited or deleted.
- Reversals provide a traceable correction mechanism.
- Locked accounting periods reject new postings.
- Financial operations must respect company-level authorization.
- Important database changes are recorded in audit logs.

## 6. Project Structure

```text
Accounting-Manager/
│
├── Backend/
│   ├── src/
│   │   ├── app.ts
│   │   ├── config/
│   │   ├── db.ts
│   │   ├── logger.ts
│   │   ├── middleware/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── companies/
│   │   │   ├── accounts/
│   │   │   ├── contacts/
│   │   │   ├── projects/
│   │   │   ├── sales/
│   │   │   ├── purchases/
│   │   │   ├── expenses/
│   │   │   ├── ledger/
│   │   │   ├── banking/
│   │   │   ├── payroll/
│   │   │   └── reports/
│   │   └── jobs/
│   │
│   ├── db/
│   │   └── migrations/
│   ├── scripts/
│   ├── tests/
│   ├── server.ts
│   ├── package.json
│   └── tsconfig.json
│
├── Frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── features/
│   │   ├── api/
│   │   ├── hooks/
│   │   ├── contexts/
│   │   └── utils/
│   ├── public/
│   ├── scripts/
│   ├── package.json
│   └── vite.config.ts
│
├── .github/
│   └── workflows/
│
└── README.md
```

The structure illustrates the major application areas. Individual modules contain their own implementation and supporting files.

## 7. Getting Started

### Prerequisites

- Node.js 20 or later.
- npm.
- PostgreSQL database or Supabase PostgreSQL.
- S3-compatible object storage for document uploads.

### 1. Clone the Repository

```bash
git clone https://github.com/ebuzztejas-source/Accounting-Manager.git

cd Accounting-Manager
```

### 2. Backend Setup

```bash
cd Backend

npm install
```

Configure the backend environment variables in `.env` using the repository's environment configuration.

Run database migrations:

```bash
npm run migrate
```

Start the development server:

```bash
npm run dev
```

The backend listens on port `4000` by default.

### 3. Frontend Setup

Open another terminal:

```bash
cd Accounting-Manager/Frontend

npm install
```

Configure the frontend environment variables and start the development server:

```bash
npm run dev
```

The Vite development server uses port `3000`.

### 4. Environment Variables

The application separates backend infrastructure configuration from frontend runtime configuration.

#### Backend — `Backend/.env`

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Application environment |
| `PORT` | Backend listening port |
| `DATABASE_URL` | PostgreSQL connection |
| `TEST_DATABASE_URL` | Test database connection |
| `PG_POOL_MAX` | Maximum database pool connections |
| `STATEMENT_TIMEOUT_MS` | SQL statement timeout |
| `IDLE_IN_TRANSACTION_TIMEOUT_MS` | Idle transaction timeout |
| `JWT_SECRET` | JWT signing secret |
| `JWT_TEST_SECRET` | Test authentication secret |
| `BOOTSTRAP_TOKEN` | Initial system bootstrap authorization |
| `BACKUP_REPORT_TOKEN` | Backup reporting authorization |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `SUPABASE_SECRET_KEY` | Supabase secret key |
| `SUPABASE_JWKS_URL` | JWT verification key endpoint |
| `STORAGE_DRIVER` | Object storage driver |
| `STORAGE_TIMEOUT_MS` | Storage request timeout |
| `STORAGE_ENDPOINT` | S3-compatible storage endpoint |
| `STORAGE_REGION` | Storage region |
| `STORAGE_BUCKET` | Storage bucket |
| `STORAGE_ACCESS_KEY` | Storage access key |
| `STORAGE_SECRET_KEY` | Storage secret |
| `STORAGE_FORCE_PATH_STYLE` | S3 path-style configuration |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API authorization |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account identifier |
| `CLOUDFLARE_ZONE_ID` | Cloudflare zone identifier |
| `CORS_ORIGINS` | Allowed frontend origins |
| `RATE_LIMIT_PER_MIN` | General API rate limit |
| `EXPORTS_RATE_LIMIT_PER_MIN` | Export request rate limit |
| `REQUEST_TIMEOUT_MS` | HTTP request timeout |
| `APP_BASE_URL` | Frontend URL used in notification email links |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | SMTP server for notification emails (optional) |
| `MAIL_FROM` / `MAIL_FROM_NAME` | Sender address and display name for emails |
| `APPROVAL_REMINDER_HOURS` | Hours a draft voucher/payroll run waits before reminders (default 24) |

#### Cash requirement request links

Each company gets an unguessable public request link
(`/request?t=<company.request_token>`) shown at the top of
**Expenses → Cash requirements**. Pin it in the company WhatsApp group —
staff tap it and fill in a simple mobile form (amount, purpose, optional
name/project/site). No login, no WhatsApp API, no extra accounts needed.

The public endpoints (`GET /api/v1/public/request-context`,
`POST /api/v1/public/cash-requirements`) are unauthenticated, rate-limited,
and keyed by the company token. A submission creates a **cash requirement**
(`CR-YYYY-NNNNN`, source `link`) and notifies owners/accountants in-app and
by email. Approvers then approve/reject/convert in the register at
`/cash-requirements` — convert turns an approved requirement into an approved
cash voucher ready to pay.

The token is generated automatically per company (migration
`024_request_token.sql`); regenerating it invalidates old links.

#### Frontend — `Frontend/.env`

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Gemini AI integration |
| `APP_URL` | Application deployment URL |
| `VITE_USE_MOCK` | Enables or disables mock API mode |
| `VITE_API_BASE_URL` | Backend API origin |
| `VITE_MOCK_MODULES` | Selects modules using mock data |

**Security:** Environment files must remain outside version control. Never expose backend secrets through frontend variables.

## 8. API Overview

The backend exposes a versioned REST API under:

```text
/api/v1
```

The API is organized into business-domain modules, keeping financial operations separated by responsibility.

| API Area | Responsibility |
|---|---|
| Authentication | Login, token management and identity |
| Companies | Company management and switching |
| Accounts | Accounting account management |
| Contacts | Customer and supplier records |
| Projects | Project and site management |
| Sales | Quotations, invoices and payments |
| Purchases | Supplier bills and payments |
| Expenses | Expense and voucher management |
| Ledger | Journal entries and financial postings |
| Banking | Bank accounts and reconciliation |
| Payroll | Employees and salary processing |
| Reports | Financial reporting and exports |

### API Infrastructure Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/ready` | Readiness check |
| GET | `/openapi.json` | OpenAPI specification |
| GET | `/docs` | Swagger API documentation |

The full endpoint definitions, request schemas and response specifications are maintained in the backend OpenAPI documentation.

## 9. Deployment Architecture

The application separates frontend delivery, backend processing, database persistence and file storage.

| Component | Deployment |
|---|---|
| Frontend | Vercel |
| Backend | Node.js hosting environment |
| Database | Supabase PostgreSQL |
| File Storage | Cloudflare R2 |
| Source Control | GitHub |
| Automated Workflows | GitHub Actions |

### Frontend Deployment

The React application is built using Vite and deployed on Vercel.

Production application:

[https://accounting-manager-seven.vercel.app/](https://accounting-manager-seven.vercel.app/)

### Backend Deployment

The backend runs as a Node.js service independently of the frontend.

The deployment process includes:

- Production environment configuration.
- Database connectivity.
- Application startup validation.
- Health and readiness checks.
- Graceful shutdown and connection-pool cleanup.

### Database and Storage

Supabase provides managed PostgreSQL infrastructure.

Cloudflare R2 provides private object storage for financial documents and supporting attachments.

### Backup and Automation

GitHub Actions supports scheduled operational workflows, including daily encrypted PostgreSQL backups.

The architecture also includes backup restoration procedures and automated smoke-testing workflows.

## 10. Security and Reliability

Financial applications require strong controls around data integrity, authorization and transaction traceability.

Accounting Manager incorporates the following security and reliability mechanisms:

| Area | Implementation |
|---|---|
| Authentication | JWT-based authentication |
| Password Security | Argon2 password hashing |
| Token Verification | JOSE |
| Authorization | Role-based permissions |
| Data Isolation | Company-scoped access |
| Database Integrity | PostgreSQL constraints and transactions |
| Financial Accuracy | Decimal.js and NUMERIC(18,2) |
| File Access | Private object storage and signed URLs |
| API Protection | Rate limiting, CORS and Helmet |
| Auditability | Database audit logging |
| Reliability | Health checks and graceful shutdown |
| Backup | Scheduled encrypted database backups |

## 11. Performance and Scalability

The system incorporates several architectural choices intended to support growing financial workloads.

### Database Performance

- PostgreSQL connection pooling.
- Query execution timeouts.
- Database-level transaction management.
- Query optimization and execution-plan analysis.

### Application Performance

- LRU caching for frequently accessed application data.
- Asynchronous document generation.
- Compressed HTTP responses.
- Request timeout controls.
- Stateless API design.

### Horizontal Scaling

The stateless backend architecture allows additional API instances to be introduced behind a load balancer without relying on shared in-memory session state.

The repository defines performance targets for list operations, financial posting and large-ledger reporting. These targets should be distinguished from independently verified production benchmarks.

## 12. Testing and Quality Assurance

Testing is designed to cover financial correctness, security boundaries and complete business workflows.

### Backend Testing

Vitest is used for automated backend testing.

Important test areas include:

- Request validation.
- Authentication and authorization.
- Cross-company data isolation.
- Financial transaction integrity.
- Concurrent operations.
- Duplicate transaction submissions.

### Frontend Testing

Playwright supports end-to-end browser testing of key user workflows.

### Engineering Quality

The project also includes:

- TypeScript type checking.
- ESLint.
- API specification checks.
- Database migration scripts.
- Performance benchmarking.
- Database backup restoration testing.

## 13. Engineering Challenges and Design Decisions

### Maintaining Financial Accuracy

Financial systems cannot rely on ordinary floating-point arithmetic. The combination of PostgreSQL fixed-precision numeric types and Decimal.js helps maintain accurate calculations.

### Preventing Invalid Ledger Transactions

The database enforces accounting invariants so that invalid financial postings cannot be accepted merely because application-level validation was bypassed.

### Supporting Multiple Companies

Company-scoped records and authorization rules provide separation between business entities while allowing centralized management.

### Managing Large Document Uploads

Direct uploads using signed URLs reduce application-server bandwidth consumption and keep private documents in object storage.

### Maintaining Transaction Traceability

Immutable posted ledger entries and reversal-based corrections preserve an auditable history of financial activity.

## 14. What This Project Demonstrates

- Designing a full-stack financial management application.
- Building versioned REST APIs with TypeScript and Express.
- Working with PostgreSQL and relational database architecture.
- Applying ACID transactions to financial workflows.
- Implementing double-entry accounting principles.
- Designing multi-company data isolation.
- Building JWT-based authentication and role-based authorization.
- Integrating Supabase and Cloudflare R2.
- Handling financial calculations using decimal precision.
- Implementing asynchronous document processing.
- Designing automated testing and operational backup workflows.
- Applying performance and scalability considerations to business systems.

## 15. Author

**Ibrahim Suphian Shelukindo**

Full-Stack Developer

- GitHub: [@ibgraphix](https://github.com/ibgraphix)
- LinkedIn: [Ibrahim Shelukindo](https://www.linkedin.com/in/ibrahim-shelukindo-a8a496225/?utm_source=chatgpt.com)

---

