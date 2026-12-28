export type { paths, RoutePath, ApiErrorBody, ApiSuccessBody } from './generated';

export type Money = string;

export type UserRole = 'owner' | 'accountant' | 'data_entry' | 'hr_payroll' | 'viewer';

export type DocumentStatus =
  | 'draft'
  | 'posted'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'void';

export type VoucherStatus = 'draft' | 'approved' | 'paid' | 'void';

export type ExportStatus = 'queued' | 'running' | 'done' | 'failed';

export type BackupStatus = 'ok' | 'stale' | 'failing' | 'running';

// Backend contract: list endpoints return meta { nextCursor } only — there is
// no hasMore/total/cursor/requestId in the envelope. Derive hasMore from
// nextCursor !== null. requestId travels in the X-Request-Id response header
// and inside error payloads, not in meta.
export interface PaginationMeta {
  nextCursor?: string | null;
  [key: string]: unknown;
}

export interface ApiResponse<T> {
  data: T;
  meta: PaginationMeta;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string | null;
    layer: string;
  };
}

export interface ApiLogEntry {
  id: string;
  timestamp: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  status: number;
  durationMs: number;
  requestId: string;
  errorCode?: string;
  errorMessage?: string;
  /** X-Cache response header (reports) — shown only on the /debug page. */
  cacheStatus?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  lastLogin: string;
}

export interface TaxRate {
  id: string;
  name: string;
  rate: string; // e.g., "18.00"
  code: string;
  isDefault: boolean;
  active: boolean;
}

export interface NumberingSettings {
  quotationPrefix: string;
  quotationNext: number;
  invoicePrefix: string;
  invoiceNext: number;
  billPrefix: string;
  billNext: number;
  expensePrefix: string;
  expenseNext: number;
  voucherPrefix: string;
  voucherNext: number;
  journalPrefix: string;
  journalNext: number;
  paymentPrefix: string;
  paymentNext: number;
  defaultPaymentTermsDays: number;
  invoiceTermsText: string;
  quotationTermsText: string;
  requireReceiptAboveAmount: Money;
}

export interface Company {
  id: string;
  name: string;
  tin: string;
  vrn: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  baseCurrency: string;
  defaultVatRate: string;
  periodLockDate: string | null;
  logoKey?: string | null;
  letterheadKey?: string | null;
  requestToken?: string | null;
  logoDataUrl?: string;
  letterheadDataUrl?: string;
  numbering: NumberingSettings;
}

export type ContactType = 'client' | 'supplier' | 'both';

export interface ContactNote {
  id: string;
  author: string;
  createdAt: string;
  text: string;
}

export interface Contact {
  id: string;
  companyId: string;
  type: ContactType;
  name: string;
  tin: string;
  vrn?: string;
  phone: string;
  email: string;
  address: string;
  balance: Money;
  creditLimit: Money;
  notes: ContactNote[];
  isActive?: boolean;
}

export interface Site {
  id: string;
  projectId: string;
  name: string;
  location: string;
  supervisor: string;
  status: 'active' | 'completed' | 'on_hold';
}

export interface Project {
  id: string;
  companyId: string;
  code: string;
  number?: string;
  name: string;
  clientId: string;
  clientName: string;
  budget: Money;
  income: Money;
  expenses: Money;
  startDate: string;
  endDate: string;
  status: 'active' | 'completed' | 'planning' | 'on_hold' | 'cancelled';
  sites: Site[];
}

export interface LineItem {
  id: string;
  description: string;
  qty: string;
  unit: string;
  unitPrice: Money;
  vatRate: string; // "18" | "0"
  lineSubtotal: Money;
  vatAmount: Money;
  lineTotal: Money;
}

export interface AttachmentItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  previewUrl: string;
  /** Slot/category tag stored server-side (e.g. 'invoice', 'efd'). */
  category?: string | null;
  /** Local File for a not-yet-uploaded attachment (real backend only). */
  file?: File;
}

export interface TimelineEvent {
  id: string;
  label: string;
  timestamp: string;
  actor: string;
  detail?: string;
}

export interface Quotation {
  id: string;
  companyId: string;
  number: string;
  clientId: string;
  clientName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  issueDate: string;
  validUntil: string;
  currency: string;
  status: 'draft' | 'posted' | 'void';
  convertedInvoiceId?: string;
  lineItems: LineItem[];
  subtotal: Money;
  vatTotal: Money;
  total: Money;
  notes: string;
  terms: string;
  attachments: AttachmentItem[];
  timeline: TimelineEvent[];
  voidReason?: string;
}

export interface Invoice {
  id: string;
  companyId: string;
  number: string;
  clientId: string;
  clientName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  status: DocumentStatus;
  lineItems: LineItem[];
  subtotal: Money;
  vatTotal: Money;
  total: Money;
  paidAmount: Money;
  balanceDue: Money;
  notes: string;
  terms: string;
  attachments: AttachmentItem[];
  timeline: TimelineEvent[];
  voidReason?: string;
}

export interface PaymentAllocation {
  documentId: string;
  documentNumber: string;
  documentDate: string;
  totalAmount: Money;
  balanceBefore: Money;
  allocatedAmount: Money;
}

export interface PaymentReceived {
  id: string;
  companyId: string;
  number: string;
  clientId: string;
  clientName: string;
  date: string;
  bankAccountId: string;
  bankAccountName: string;
  method: 'bank_transfer' | 'cheque' | 'cash' | 'mobile_money';
  reference: string;
  amount: Money;
  unallocatedAmount: Money;
  allocations: PaymentAllocation[];
  notes: string;
  status?: 'posted' | 'void';
}

export interface Bill {
  id: string;
  companyId: string;
  number: string;
  supplierBillNumber: string;
  supplierId: string;
  supplierName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  status: DocumentStatus;
  lineItems: LineItem[];
  subtotal: Money;
  vatTotal: Money;
  total: Money;
  paidAmount: Money;
  balanceDue: Money;
  notes: string;
  terms: string;
  receiptAttachment: AttachmentItem | null;
  attachments: AttachmentItem[];
  timeline: TimelineEvent[];
  voidReason?: string;
}

export interface PaymentMade {
  id: string;
  companyId: string;
  number: string;
  supplierId: string;
  supplierName: string;
  date: string;
  bankAccountId: string;
  bankAccountName: string;
  method: 'bank_transfer' | 'cheque' | 'cash' | 'mobile_money';
  reference: string;
  amount: Money;
  unallocatedAmount: Money;
  allocations: PaymentAllocation[];
  notes: string;
  status?: 'posted' | 'void';
}

export interface Expense {
  id: string;
  companyId: string;
  number: string;
  date: string;
  supplierId?: string;
  supplierName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  accountId: string;
  accountName: string;
  paidFromAccountId: string;
  description: string;
  subtotal: Money;
  vatAmount: Money;
  vatTreatment?: 'standard' | 'exempt' | 'non_creditable';
  total: Money;
  status: VoucherStatus;
  approvedBy?: string;
  approvedAt?: string;
  paidAt?: string;
  receiptAttachment: AttachmentItem | null;
  notes: string;
}

export interface CashVoucher {
  id: string;
  companyId: string;
  number: string;
  date: string;
  payeeName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  accountId: string;
  accountName: string;
  purpose: string;
  amount: Money;
  status: VoucherStatus;
  preparedBy: string;
  approvedBy?: string;
  approvedAt?: string;
  paidAt?: string;
  receiptAttachment: AttachmentItem | null;
  notes: string;
}

export interface ReceiptLibraryItem {
  id: string;
  companyId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  uploadedAt: string;
  documentType:
    | 'bill'
    | 'expense'
    | 'cash_voucher'
    | 'payment'
    | 'bank_transfer'
    | 'payroll_run'
    | 'cash_requirement'
    | 'salary_advance';
  documentId: string;
  documentNumber: string;
  supplierName: string;
  projectId: string;
  projectName: string;
  siteId?: string;
  siteName?: string;
  amount: Money;
  date: string;
}

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface Account {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: AccountType;
  subType: string;
  balance: Money;
  active: boolean;
  system?: boolean;
  systemKey?: string | null;
}

export interface JournalLine {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  description: string;
  projectId?: string;
  projectName?: string;
  debit: Money;
  credit: Money;
}

export interface JournalEntry {
  id: string;
  companyId: string;
  number: string;
  date: string;
  reference: string;
  memo: string;
  status: 'draft' | 'posted' | 'reversed' | 'void';
  reversedByJournalId?: string;
  lines: JournalLine[];
  totalDebit: Money;
  totalCredit: Money;
  createdBy: string;
  createdAt: string;
}

export interface LedgerRow {
  id: string;
  date: string;
  sourceType: string;
  sourceId: string;
  sourceNumber: string;
  description: string;
  projectName?: string;
  debit: Money;
  credit: Money;
  runningBalance: Money;
}

export interface BankAccount {
  id: string;
  companyId: string;
  name: string;
  bankName: string;
  accountNumber: string;
  currency: string;
  glAccountId: string;
  ledgerBalance: Money;
  statementBalance: Money;
  lastReconciledDate: string | null;
}

export interface BankTransfer {
  id: string;
  companyId: string;
  number: string;
  date: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amount: Money;
  reference: string;
  notes: string;
  status?: 'posted' | 'void';
}

export interface BankStatementLine {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  reference: string;
  amount: Money; // positive credit, negative debit
  cleared: boolean;
  matchedLedgerTxId?: string;
  confidence?: number;
}

export interface LedgerTransactionForRecon {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  reference: string;
  amount: Money;
  cleared: boolean;
  matchedStatementLineId?: string;
  /** Backend bank_reconciliation_items.id — needed for unmatch. */
  reconItemId?: string;
}

export interface ReconciliationSession {
  id: string;
  companyId: string;
  bankAccountId: string;
  bankAccountName: string;
  statementDate: string;
  statementEndingBalance: Money;
  openingClearedBalance: Money;
  status: 'in_progress' | 'completed';
  completedAt?: string;
  completedBy?: string;
  statementLines: BankStatementLine[];
  ledgerTransactions: LedgerTransactionForRecon[];
  /** API-computed values (real backend path) — display these, never recompute. */
  apiClearedBalance?: string;
  apiDifference?: string;
}

export interface EmployeePayItem {
  id: string;
  name: string;
  type: 'earning' | 'deduction';
  amount: Money;
  taxable: boolean;
}

export interface Employee {
  id: string;
  companyId: string;
  employeeNo: string;
  fullName: string;
  roleTitle: string;
  department: string;
  projectId?: string;
  projectName?: string;
  tin: string;
  nssfNo: string;
  bankName: string;
  bankAccountNo: string;
  phone: string;
  email: string;
  hireDate: string;
  basicSalary: Money;
  housingAllowance: Money;
  transportAllowance: Money;
  active: boolean;
  payItems: EmployeePayItem[];
}

export interface SalaryAdvance {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName: string;
  date: string;
  amount: Money;
  monthlyRecovery: Money;
  recoveredAmount: Money;
  balanceRemaining: Money;
  reason: string;
  status: 'active' | 'recovered';
}

export interface PayrollLine {
  id: string;
  employeeId: string;
  employeeNo: string;
  employeeName: string;
  roleTitle: string;
  basicSalary: Money;
  allowances: Money;
  overtime: Money;
  grossPay: Money;
  nssfEmployee: Money; // 10%
  nssfEmployer: Money; // 10%
  paye: Money;
  sdl: Money; // 3.5% employer
  wcf: Money; // 0.5% employer
  advanceRecovery: Money;
  otherDeductions: Money;
  netPay: Money;
}

export interface PayrollRun {
  id: string;
  companyId: string;
  number: string;
  periodLabel: string; // e.g., "November 2026"
  periodStart: string;
  periodEnd: string;
  payDate: string;
  status: 'draft' | 'approved' | 'paid' | 'void';
  approvedBy?: string;
  approvedAt?: string;
  paidAt?: string;
  lines: PayrollLine[];
  totalGross: Money;
  totalNssfEmployee: Money;
  totalPaye: Money;
  totalAdvanceRecovery: Money;
  totalNet: Money;
  totalSdl: Money;
  totalWcf: Money;
  /** Employee count from the list endpoint (lines are only loaded on detail). */
  itemCount?: number;
}

export interface ExportJob {
  id: string;
  companyId: string;
  title: string;
  format: 'xlsx' | 'pdf' | 'csv';
  reportType: string;
  createdAt: string;
  createdBy: string;
  status: ExportStatus;
  progress: number;
  fileSize?: string;
  errorMessage?: string;
}

export interface AuditLogEntry {
  id: string;
  companyId: string;
  timestamp: string;
  userId: string;
  userName: string;
  recordType: string;
  recordId: string;
  recordLabel: string;
  action: 'create' | 'update' | 'post' | 'approve' | 'pay' | 'void' | 'reconcile' | 'lock_period';
  summary: string;
  changes: Array<{ field: string; before: string; after: string }>;
}

export interface BackupRun {
  id: string;
  timestamp: string;
  type: 'automated' | 'manual';
  status: BackupStatus;
  sizeMb: string;
  durationSec: number;
  checksum: string;
  notes: string;
}

export interface DashboardSummary {
  salesThisMonth: Money;
  salesLastMonth: Money;
  expensesThisMonth: Money;
  expensesLastMonth: Money;
  receivables: Money;
  receivablesLastMonth: Money;
  payables: Money;
  payablesLastMonth: Money;
  cashBalance: Money;
  cashBalanceLastMonth: Money;
  monthlySeries: Array<{ month: string; sales: number; expenses: number }>;
  topProjects: Array<{
    id: string;
    name: string;
    income: Money;
    expenses: Money;
    profit: Money;
  }>;
  overdueInvoices: Invoice[];
  cashByAccount: BankAccount[];
}

export interface AppNotification {
  id: string;
  companyId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export type CashRequirementStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'converted'
  | 'cancelled';

export interface CashRequirement {
  id: string;
  companyId: string;
  requirementNo: string;
  amount: string;
  purpose: string;
  projectId: string | null;
  projectName: string | null;
  siteId: string | null;
  siteName: string | null;
  requesterName: string | null;
  requesterPhone: string | null;
  status: CashRequirementStatus;
  source: 'whatsapp' | 'manual' | 'link';
  rawMessage: string | null;
  rejectionReason: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  voucherId: string | null;
  voucherNo: string | null;
  expenseId: string | null;
  createdAt: string;
}
