import type {
  Account,
  AuditLogEntry,
  BackupRun,
  BankAccount,
  BankTransfer,
  Bill,
  CashVoucher,
  Company,
  Contact,
  Employee,
  Expense,
  ExportJob,
  Invoice,
  JournalEntry,
  PaymentMade,
  PaymentReceived,
  PayrollRun,
  Project,
  Quotation,
  ReconciliationSession,
  SalaryAdvance,
  TaxRate,
  UserProfile,
} from '../types';
import {
  SEED_ACCOUNTS,
  SEED_ADVANCES,
  SEED_BACKUPS,
  SEED_BANK_ACCOUNTS,
  SEED_COMPANIES,
  SEED_CONTACTS,
  SEED_EMPLOYEES,
  SEED_PROJECTS,
  SEED_TAX_RATES,
  SEED_USERS,
} from './seedPart1';
import {
  SEED_AUDIT_LOGS,
  SEED_BILLS,
  SEED_EXPENSES,
  SEED_EXPORTS,
  SEED_INVOICES,
  SEED_JOURNALS,
  SEED_PAYMENTS_MADE,
  SEED_PAYMENTS_RECEIVED,
  SEED_PAYROLL_RUNS,
  SEED_QUOTATIONS,
  SEED_RECONCILIATIONS,
  SEED_VOUCHERS,
} from './seedPart2';

export interface MockDatabase {
  companies: Company[];
  contacts: Contact[];
  projects: Project[];
  accounts: Account[];
  bankAccounts: BankAccount[];
  bankTransfers: BankTransfer[];
  reconciliations: ReconciliationSession[];
  quotations: Quotation[];
  invoices: Invoice[];
  paymentsReceived: PaymentReceived[];
  bills: Bill[];
  paymentsMade: PaymentMade[];
  expenses: Expense[];
  vouchers: CashVoucher[];
  journals: JournalEntry[];
  employees: Employee[];
  advances: SalaryAdvance[];
  payrollRuns: PayrollRun[];
  exports: ExportJob[];
  auditLogs: AuditLogEntry[];
  backups: BackupRun[];
  taxRates: TaxRate[];
  users: UserProfile[];
}

export const mockDb: MockDatabase = {
  companies: structuredClone(SEED_COMPANIES),
  contacts: structuredClone(SEED_CONTACTS),
  projects: structuredClone(SEED_PROJECTS),
  accounts: structuredClone(SEED_ACCOUNTS),
  bankAccounts: structuredClone(SEED_BANK_ACCOUNTS),
  bankTransfers: [
    {
      id: 'trf-1',
      companyId: 'comp-mlima',
      number: 'TRF-2026-001',
      date: '2026-11-15',
      fromAccountId: 'bnk-1',
      fromAccountName: 'CRDB Corporate TZS',
      toAccountId: 'bnk-3',
      toAccountName: 'Stanbic Operational & Petty Cash',
      amount: '5000000.00',
      reference: 'INTERNAL-IMPREST-NOV',
      notes: 'Monthly site petty cash replenishment transfer.',
    },
  ],
  reconciliations: structuredClone(SEED_RECONCILIATIONS),
  quotations: structuredClone(SEED_QUOTATIONS),
  invoices: structuredClone(SEED_INVOICES),
  paymentsReceived: structuredClone(SEED_PAYMENTS_RECEIVED),
  bills: structuredClone(SEED_BILLS),
  paymentsMade: structuredClone(SEED_PAYMENTS_MADE),
  expenses: structuredClone(SEED_EXPENSES),
  vouchers: structuredClone(SEED_VOUCHERS),
  journals: structuredClone(SEED_JOURNALS),
  employees: structuredClone(SEED_EMPLOYEES),
  advances: structuredClone(SEED_ADVANCES),
  payrollRuns: structuredClone(SEED_PAYROLL_RUNS),
  exports: structuredClone(SEED_EXPORTS),
  auditLogs: structuredClone(SEED_AUDIT_LOGS),
  backups: structuredClone(SEED_BACKUPS),
  taxRates: structuredClone(SEED_TAX_RATES),
  users: structuredClone(SEED_USERS),
};

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): void {
  mockDb.auditLogs.unshift({
    ...entry,
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
  });
}

export function nextDocNumber(companyId: string, kind: 'quotation' | 'invoice' | 'bill' | 'expense' | 'voucher' | 'journal' | 'payment'): string {
  const company = mockDb.companies.find((c) => c.id === companyId);
  if (!company) return `DOC-${Date.now()}`;
  const n = company.numbering;
  const map = {
    quotation: { prefix: n.quotationPrefix, seq: n.quotationNext++ },
    invoice: { prefix: n.invoicePrefix, seq: n.invoiceNext++ },
    bill: { prefix: n.billPrefix, seq: n.billNext++ },
    expense: { prefix: n.expensePrefix, seq: n.expenseNext++ },
    voucher: { prefix: n.voucherPrefix, seq: n.voucherNext++ },
    journal: { prefix: n.journalPrefix, seq: n.journalNext++ },
    payment: { prefix: n.paymentPrefix, seq: n.paymentNext++ },
  }[kind];
  return `${map.prefix}${String(map.seq).padStart(3, '0')}`;
}
