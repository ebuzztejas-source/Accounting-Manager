import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { RequirePermission } from './auth/RequirePermission';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/Toast';

import { LoginPage } from './features/auth/LoginPage';
import { SelectCompanyPage } from './features/auth/SelectCompanyPage';
import { DashboardPage } from './features/dashboard/DashboardPage';

import { QuotationsListPage } from './features/sales/QuotationsListPage';
import { QuotationEditorPage } from './features/sales/QuotationEditorPage';
import { InvoicesListPage } from './features/sales/InvoicesListPage';
import { InvoiceEditorPage } from './features/sales/InvoiceEditorPage';
import { PaymentsReceivedListPage } from './features/sales/PaymentsReceivedListPage';
import { PaymentReceivedFormPage } from './features/sales/PaymentReceivedFormPage';

import { BillsListPage } from './features/purchases/BillsListPage';
import { ImportBillsPage } from './features/purchases/ImportBillsPage';
import { BillEditorPage } from './features/purchases/BillEditorPage';
import { PaymentsMadeListPage } from './features/purchases/PaymentsMadeListPage';
import { PaymentMadeFormPage } from './features/purchases/PaymentMadeFormPage';

import { ExpensesListPage } from './features/expenses/ExpensesListPage';
import { ExpenseEditorPage } from './features/expenses/ExpenseEditorPage';
import { CashVouchersListPage } from './features/expenses/CashVouchersListPage';
import { CashVoucherEditorPage } from './features/expenses/CashVoucherEditorPage';
import { ApprovalsPage } from './features/approvals/ApprovalsPage';
import { CashRequirementsPage } from './features/cashrequirements/CashRequirementsPage';
import { RequestPage } from './features/cashrequirements/RequestPage';

import { ReceiptsLibraryPage } from './features/receipts/ReceiptsLibraryPage';
import { DocumentsPage } from './features/documents/DocumentsPage';
import { CashRegisterPage } from './features/cashregister/CashRegisterPage';

import { ContactsListPage } from './features/contacts/ContactsListPage';
import { ContactDetailPage } from './features/contacts/ContactDetailPage';

import { ProjectsListPage } from './features/projects/ProjectsListPage';
import { ProjectDetailPage } from './features/projects/ProjectDetailPage';

import { JournalEntriesListPage } from './features/accounting/JournalEntriesListPage';
import { JournalEntryEditorPage } from './features/accounting/JournalEntryEditorPage';
import { ChartOfAccountsPage } from './features/accounting/ChartOfAccountsPage';
import { LedgersPage } from './features/accounting/LedgersPage';

import { BankAccountsPage } from './features/banking/BankAccountsPage';
import { BankTransfersPage } from './features/banking/BankTransfersPage';
import { ImportStatementPage } from './features/banking/ImportStatementPage';
import { ReconciliationPage } from './features/banking/ReconciliationPage';

import { EmployeesListPage } from './features/payroll/EmployeesListPage';
import { EmployeeDetailPage } from './features/payroll/EmployeeDetailPage';
import { EmployeeEditorPage } from './features/payroll/EmployeeEditorPage';
import { AdvancesPage } from './features/payroll/AdvancesPage';
import { PayrollRunsListPage } from './features/payroll/PayrollRunsListPage';
import { PayrollRunDetailPage } from './features/payroll/PayrollRunDetailPage';
import { StatutorySummaryPage } from './features/payroll/StatutorySummaryPage';

import { ReportsHubPage } from './features/reports/ReportsHubPage';
import { ReportViewerPage } from './features/reports/ReportViewerPage';
import { ExportsPage } from './features/exports/ExportsPage';

import { CompanySettingsPage } from './features/settings/CompanySettingsPage';
import { UsersRolesPage } from './features/settings/UsersRolesPage';
import { TaxRatesPage } from './features/settings/TaxRatesPage';
import { NumberingSettingsPage } from './features/settings/NumberingSettingsPage';

import { BackupsPage } from './features/audit/BackupsPage';
import { DebugLogsPage } from './features/debug/DebugLogsPage';

import { CompanySetupPage } from './features/onboarding/CompanySetupPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center">
        <div className="text-sm text-[#64748B]">Restoring session…</div>
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}


const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/select-company',
    element: (
      <RequireAuth>
        <SelectCompanyPage />
      </RequireAuth>
    ),
  },
  {
    // Public cash-request form — no login; the ?t= token identifies the company.
    path: '/request',
    element: <RequestPage />,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'setup/certificates', element: <CompanySetupPage /> },
      { path: 'certificates', element: <CompanySetupPage /> },

      // Sales
      { path: 'sales/quotations', element: <QuotationsListPage /> },
      { path: 'sales/quotations/new', element: <QuotationEditorPage /> },
      { path: 'sales/quotations/:id', element: <QuotationEditorPage /> },
      { path: 'sales/invoices', element: <InvoicesListPage /> },
      { path: 'sales/invoices/new', element: <InvoiceEditorPage /> },
      { path: 'sales/invoices/:id', element: <InvoiceEditorPage /> },
      { path: 'sales/payments', element: <PaymentsReceivedListPage /> },
      { path: 'sales/payments/new', element: <PaymentReceivedFormPage /> },

      // Purchases
      { path: 'purchases/bills', element: <BillsListPage /> },
      { path: 'purchases/bills/new', element: <BillEditorPage /> },
      { path: 'purchases/bills/:id', element: <BillEditorPage /> },
      { path: 'purchases/bills/import', element: <ImportBillsPage /> },
      { path: 'purchases/payments', element: <PaymentsMadeListPage /> },
      { path: 'purchases/payments/new', element: <PaymentMadeFormPage /> },

      // Expenses & Cash Vouchers
      { path: 'expenses', element: <ExpensesListPage /> },
      { path: 'expenses/new', element: <ExpenseEditorPage /> },
      { path: 'expenses/:id', element: <ExpenseEditorPage /> },
      { path: 'cash-vouchers', element: <CashVouchersListPage /> },
      { path: 'cash-vouchers/new', element: <CashVoucherEditorPage /> },
      { path: 'cash-vouchers/:id', element: <CashVoucherEditorPage /> },
      { path: 'approvals', element: <RequirePermission permission="approve_voucher"><ApprovalsPage /></RequirePermission> },
      { path: 'cash-requirements', element: <CashRequirementsPage /> },

      // Receipts Library & Company Documents
      { path: 'receipts', element: <ReceiptsLibraryPage /> },
      { path: 'documents', element: <DocumentsPage /> },
      { path: 'cash-register', element: <CashRegisterPage /> },

      // Contacts
      { path: 'contacts', element: <ContactsListPage /> },
      { path: 'contacts/:id', element: <ContactDetailPage /> },

      // Projects & Sites
      { path: 'projects', element: <ProjectsListPage /> },
      { path: 'projects/:id', element: <ProjectDetailPage /> },

      // Accounting
      { path: 'accounting/journal', element: <JournalEntriesListPage /> },
      { path: 'accounting/journal/new', element: <JournalEntryEditorPage /> },
      { path: 'accounting/journal/:id', element: <JournalEntryEditorPage /> },
      { path: 'accounting/chart-of-accounts', element: <ChartOfAccountsPage /> },
      { path: 'accounting/ledger', element: <LedgersPage /> },

      // Banking
      { path: 'banking/accounts', element: <BankAccountsPage /> },
      { path: 'banking/transfers', element: <BankTransfersPage /> },
      { path: 'banking/import', element: <ImportStatementPage /> },
      { path: 'banking/reconcile/:id', element: <ReconciliationPage /> },

      // Payroll
      { path: 'payroll/employees', element: <RequirePermission permission="manage_payroll"><EmployeesListPage /></RequirePermission> },
      { path: 'payroll/employees/new', element: <RequirePermission permission="manage_payroll"><EmployeeEditorPage /></RequirePermission> },
      { path: 'payroll/employees/:id', element: <RequirePermission permission="manage_payroll"><EmployeeDetailPage /></RequirePermission> },
      { path: 'payroll/advances', element: <RequirePermission permission="manage_payroll"><AdvancesPage /></RequirePermission> },
      { path: 'payroll/runs', element: <RequirePermission permission="manage_payroll"><PayrollRunsListPage /></RequirePermission> },
      { path: 'payroll/runs/:id', element: <RequirePermission permission="manage_payroll"><PayrollRunDetailPage /></RequirePermission> },
      { path: 'payroll/statutory', element: <RequirePermission permission="manage_payroll"><StatutorySummaryPage /></RequirePermission> },

      // Reports & Exports
      { path: 'reports', element: <RequirePermission permission="view_reports"><ReportsHubPage /></RequirePermission> },
      { path: 'reports/:reportKey', element: <RequirePermission permission="view_reports"><ReportViewerPage /></RequirePermission> },
      { path: 'exports', element: <RequirePermission permission="reports.export"><ExportsPage /></RequirePermission> },

      // Settings
      { path: 'settings/company', element: <RequirePermission permission="manage_settings"><CompanySettingsPage /></RequirePermission> },
      { path: 'settings/users', element: <RequirePermission permission="manage_users"><UsersRolesPage /></RequirePermission> },
      { path: 'settings/tax-rates', element: <RequirePermission permission="manage_settings"><TaxRatesPage /></RequirePermission> },
      { path: 'settings/numbering', element: <RequirePermission permission="manage_settings"><NumberingSettingsPage /></RequirePermission> },

      // Activity Log, Backups, and Developer Debug
      { path: 'backups', element: <RequirePermission permission="view_audit"><BackupsPage /></RequirePermission> },
      { path: 'debug', element: <RequirePermission permission="view_audit"><DebugLogsPage /></RequirePermission> },

      // Fallback
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
