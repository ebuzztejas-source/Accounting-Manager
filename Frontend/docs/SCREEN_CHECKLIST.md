# TAS Accounting — Screen Implementation Checklist

- [x] **1. Auth & Company Selection**: `/login`, `/select-company`
- [x] **2. Dashboard**: `/` (KPI cards with % vs last month, 12-month Sales vs Expenses bar chart, Top 5 Projects profit, Overdue invoices table, Recent activity, Cash by account)
- [x] **3. Sales**: `/sales/quotations`, `/sales/quotations/new`, `/sales/quotations/:id`, `/sales/invoices`, `/sales/invoices/new`, `/sales/invoices/:id`, `/sales/payments`, `/sales/payments/new`
- [x] **4. Purchases**: `/purchases/bills`, `/purchases/bills/new`, `/purchases/bills/:id`, `/purchases/payments`, `/purchases/payments/new`
- [x] **5. Expenses & Cash Vouchers**: `/expenses`, `/expenses/new`, `/expenses/:id`, `/cash-vouchers`, `/cash-vouchers/new`, `/cash-vouchers/:id`
- [x] **6. Receipts Library**: `/receipts` (search/filters, grid & table toggle, zoom/preview drawer, linked document button)
- [x] **7. Contacts**: `/contacts`, `/contacts/:id` (Clients & Suppliers tabs, balance cards, Documents, Statement, Details, Notes)
- [x] **8. Projects & Sites**: `/projects`, `/projects/:id` (budget progress bar, income/expenses/profit cards, Sites CRUD tab, P&L tab, Documents tab)
- [x] **9. Accounting**: `/accounting/journal`, `/accounting/journal/new`, `/accounting/journal/:id`, `/accounting/chart-of-accounts`, `/accounting/ledger`
- [x] **10. Banking & Reconciliation**: `/banking/accounts`, `/banking/transfers`, `/banking/import`, `/banking/reconcile/:id`
- [x] **11. Payroll**: `/payroll/employees`, `/payroll/employees/:id`, `/payroll/advances`, `/payroll/runs`, `/payroll/runs/:id`, `/payroll/statutory`
- [x] **12. Financial Reports**: `/reports`, `/reports/profit-and-loss`, `/reports/balance-sheet`, `/reports/trial-balance`, `/reports/vat-report`, `/reports/receivables-ageing`, `/reports/payables-ageing`, `/reports/balances-owed`, `/reports/cash-position`
- [x] **13. Exports**: `/exports` (queued/running/done/failed chips, progress bars, download & retry)
- [x] **14. Settings**: `/settings/company`, `/settings/users`, `/settings/tax-rates`, `/settings/numbering`
- [x] **15. Activity Log & Backups**: `/audit` (multi-filter + What changed diff drawer), `/backups` (health card, manual backup trigger, 30 runs, restore guide modal)
- [x] **16. Hidden Developer Logs**: `/debug` (last 200 API calls & last 50 errors with Copy logs)
