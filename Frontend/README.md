# TAS Accounting — Construction Cloud Accounting (Tanzania)

Cloud accounting frontend built for Tanzanian construction companies using React, TypeScript (strict), Tailwind CSS, React Router, TanStack Query, React Hook Form, Zod, Recharts, and `decimal.js`.

## Key Accounting & Construction Features
- **Multi-Company Ledgers**: Switch between Tanzanian construction entities (`Mlima Construction Ltd`, `Kilimani Builders Co`) with persistent active company context and TIN/VRN display.
- **Projects & Sites**: Track budgets, contract income, site expenses, and net profit per project and physical construction site.
- **Tanzania VAT (18%) & EFD Compliance**: Automatic 18% VAT calculations via `decimal.js`, duplicate supplier bill warnings, required EFD receipt attachments on bills/expenses, and TRA VAT Return summaries.
- **Payroll & Statutory Deductions**: Tanzania PAYE brackets, NSSF (10% employee + 10% employer), SDL (3.5%), WCF (0.5%), salary advance recovery, and printable payslips.
- **Bank Reconciliation**: Two-panel bank statement vs ledger reconciliation workspace with auto-matching by exact/near amount & reference and live difference calculation.
- **Role-Based Access & Audit Trail**: Dev role switcher (`Owner`, `Accountant`, `Data Entry`, `HR & Payroll`, `Viewer`), period lock enforcement, and field-level diff audit logs.

## Application Routes

### Auth & Workspace Selection
- `/login` — Sign-in form (`LoginPage`)
- `/select-company` — Multi-company selector (`SelectCompanyPage`)

### Core & Sales
- `/` — Executive KPIs, 12-month Sales vs Expenses chart, Top 5 Projects profit, Overdue invoices, Activity, Cash by account (`DashboardPage`)
- `/sales/quotations`, `/sales/quotations/new`, `/sales/quotations/:id` — Quotations list & editor with Convert to Invoice (`QuotationsListPage`, `QuotationEditorPage`)
- `/sales/invoices`, `/sales/invoices/new`, `/sales/invoices/:id` — Invoices list & editor with line items, VAT 18%, timeline, void dialog, print/PDF (`InvoicesListPage`, `InvoiceEditorPage`)
- `/sales/payments`, `/sales/payments/new` — Payments received list & multi-invoice allocation form (`PaymentsReceivedListPage`, `PaymentReceivedFormPage`)

### Purchases & Expenses
- `/purchases/bills`, `/purchases/bills/new`, `/purchases/bills/:id` — Supplier bills with required EFD receipt upload & duplicate bill number warning (`BillsListPage`, `BillEditorPage`)
- `/purchases/payments`, `/purchases/payments/new` — Payments made list & bill allocation form (`PaymentsMadeListPage`, `PaymentMadeFormPage`)
- `/expenses`, `/expenses/new`, `/expenses/:id` — Site expenses with Draft → Approved → Paid workflow stepper (`ExpensesListPage`, `ExpenseEditorPage`)
- `/cash-vouchers`, `/cash-vouchers/new`, `/cash-vouchers/:id` — Petty cash vouchers with printable layout & approval workflow (`CashVouchersListPage`, `CashVoucherEditorPage`)
- `/receipts` — Searchable Receipts Library with grid/table toggle and zoom/preview drawer (`ReceiptsLibraryPage`)

### Contacts & Projects
- `/contacts`, `/contacts/:id` — Clients & Suppliers directory and detail view with Documents, Statement ledger, Details, Notes (`ContactsListPage`, `ContactDetailPage`)
- `/projects`, `/projects/:id` — Construction projects list, budget progress, Sites manager, P&L, and Documents (`ProjectsListPage`, `ProjectDetailPage`)

### Accounting & Banking
- `/accounting/journal`, `/accounting/journal/new`, `/accounting/journal/:id` — Balanced double-entry manual journal editor with reversal support (`JournalEntriesListPage`, `JournalEntryEditorPage`)
- `/accounting/chart-of-accounts` — Grouped Chart of Accounts tree with add/edit drawer (`ChartOfAccountsPage`)
- `/accounting/ledger` — General & sub-ledger explorer for Account, Client, Supplier, or Project (`LedgersPage`)
- `/banking/accounts` — Bank & petty cash account cards (`BankAccountsPage`)
- `/banking/transfers` — Inter-account transfers list & drawer (`BankTransfersPage`)
- `/banking/import` — 3-step CSV bank statement import wizard (`ImportStatementPage`)
- `/banking/reconcile/:id` — Two-panel bank reconciliation workspace (`ReconciliationPage`)

### Payroll & Statutory
- `/payroll/employees`, `/payroll/employees/:id` — Construction staff directory, TIN/NSSF profile, recurring pay items (`EmployeesListPage`, `EmployeeDetailPage`)
- `/payroll/advances` — Staff salary advances & monthly recovery tracker (`AdvancesPage`)
- `/payroll/runs`, `/payroll/runs/:id` — Monthly payroll runs with Draft → Approved → Paid stepper and printable payslips (`PayrollRunsListPage`, `PayrollRunDetailPage`, `PayslipModal`)
- `/payroll/statutory` — PAYE, NSSF, SDL, and WCF statutory remittance summary with CSV export (`StatutorySummaryPage`)

### Reports, Exports, Settings, Audit & Debug
- `/reports`, `/reports/:reportKey` — Hub & viewer for Profit & Loss, Balance Sheet, Trial Balance, VAT Report, Receivables Ageing, Payables Ageing, Balances Owed, Cash Position (`ReportsHubPage`, `ReportViewerPage`)
- `/exports` — Background export queue with progress bars, download, and retry (`ExportsPage`)
- `/settings/company` — Company details, logo/letterhead upload, VAT & lock date (`CompanySettingsPage`)
- `/settings/users` — Team user management & role assignment (`UsersRolesPage`)
- `/settings/tax-rates` — VAT & tax rate configuration (`TaxRatesPage`)
- `/settings/numbering` — Document numbering prefixes, payment terms, receipt threshold (`NumberingSettingsPage`)
- `/audit` — Activity log with field-level diff drawer (`ActivityLogPage`)
- `/backups` — Snapshot health & 30-day backup log with restore guide (`BackupsPage`, `RestoreGuideModal`)
- `/debug` — Hidden developer log viewer displaying last 200 API calls & last 50 errors (`DebugLogsPage`)

## Reusable UI Components (`src/components/`)
- `AppShell.tsx`, `CompanySwitcher.tsx`, `CommandSearch.tsx`
- `PageHeader.tsx`, `FilterBar.tsx`, `DataTable.tsx`, `Tabs.tsx`, `Stepper.tsx`
- `KpiCard.tsx`, `ChartCard.tsx`, `StatusChip.tsx`, `StatusTimeline.tsx`
- `MoneyCell.tsx`, `MoneyInput.tsx`, `DatePicker.tsx`
- `ContactPicker.tsx`, `AccountPicker.tsx`, `ProjectSitePicker.tsx`
- `LineItemsEditor.tsx`, `TotalsBox.tsx`, `AttachmentDropzone.tsx`
- `Drawer.tsx`, `ConfirmDialog.tsx`, `ReasonDialog.tsx`, `UnsavedChangesGuard.tsx`
- `PrintLetterhead.tsx`, `Skeleton.tsx`, `EmptyState.tsx`, `ErrorBanner.tsx`, `Toast.tsx`
