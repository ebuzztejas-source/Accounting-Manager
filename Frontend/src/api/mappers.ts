import type {
  Account, BankAccount, BankStatementLine, BankTransfer, Contact, ContactNote,
  Employee, EmployeePayItem, JournalEntry, LedgerRow, LedgerTransactionForRecon,
  PayrollLine, PayrollRun, Project, SalaryAdvance, Site, TaxRate,
} from './types';

/**
 * Backend view-models (flat DB rows) → frontend view-models.
 * Only applied on the real API path via RequestOptions.mapResponse.
 */

export interface BackendContactView {
  id: string;
  companyId: string;
  type: string;
  name: string;
  tin: string | null;
  vrn: string | null;
  contactPerson?: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTermsDays?: number | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function contactViewToContact(v: BackendContactView): Contact {
  const notes: ContactNote[] = v.notes
    ? [{ id: `note-${v.id}`, author: v.contactPerson ?? '', createdAt: v.updatedAt?.slice(0, 10) ?? '', text: v.notes }]
    : [];
  return {
    id: v.id,
    companyId: v.companyId,
    type: (v.type as Contact['type']) ?? 'both',
    name: v.name,
    tin: v.tin ?? '',
    vrn: v.vrn ?? undefined,
    phone: v.phone ?? '',
    email: v.email ?? '',
    address: v.address ?? '',
    balance: '0.00',
    creditLimit: '0.00',
    notes,
    isActive: v.isActive,
  };
}

export interface BackendProjectView {
  id: string;
  companyId: string;
  code: string;
  number?: string | null;
  name: string;
  clientId: string | null;
  clientName?: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  budgetAmount: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export function projectViewToProject(v: BackendProjectView, sites: Site[] = []): Project {
  return {
    id: v.id,
    companyId: v.companyId,
    code: v.code,
    number: v.number ?? '',
    name: v.name,
    clientId: v.clientId ?? '',
    clientName: v.clientName ?? '',
    budget: v.budgetAmount ?? '0.00',
    income: '0.00',
    expenses: '0.00',
    startDate: v.startDate ?? '',
    endDate: v.endDate ?? '',
    status: v.status === 'on_hold' || v.status === 'cancelled' ? 'active' : (v.status as Project['status']),
    sites,
  };
}

export interface BackendSiteView {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  location: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function siteViewToSite(v: BackendSiteView): Site {
  return {
    id: v.id,
    projectId: v.projectId,
    name: v.name,
    location: v.location ?? '',
    supervisor: '',
    status: v.isActive ? 'active' : 'completed',
  };
}

export interface BackendProjectSummary {
  projectId: string;
  income: string;
  expenses: string;
  profit: string;
  budgetAmount: string | null;
  budgetUsedPct: number | null;
}

export interface BackendAccountView {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: string;
  subtype: string | null;
  parentId: string | null;
  systemKey: string | null;
  isSystem: boolean;
  isActive: boolean;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  balance?: string;
}

export function accountViewToAccount(v: BackendAccountView): Account {
  return {
    id: v.id,
    companyId: v.companyId,
    code: v.code,
    name: v.name,
    type: v.type as Account['type'],
    subType: v.subtype ?? '',
    balance: v.balance ?? '0.00',
    active: v.isActive,
    system: v.isSystem,
  };
}

export interface BackendTaxRateView {
  id: string;
  companyId: string;
  name: string;
  rate: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function taxRateViewToTaxRate(v: BackendTaxRateView): TaxRate {
  return {
    id: v.id,
    name: v.name,
    rate: v.rate,
    code: '',
    isDefault: v.isDefault,
    active: v.isActive,
  };
}

// ---------- transaction documents ----------

export interface BackendDocItem {
  id?: string;
  lineNo?: number;
  description: string;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  taxRate: string;
  lineSubtotal: string;
  lineTax?: string;
  lineTotal: string;
  incomeAccountId?: string | null;
  expenseAccountId?: string | null;
}

export interface BackendInvoiceView {
  id: string; companyId: string; number: string;
  contactId: string; contactName?: string | null;
  projectId: string | null; projectName?: string | null;
  siteId: string | null; siteName?: string | null; quotationId?: string | null;
  issueDate: string; dueDate: string; status: string; currency: string;
  exchangeRate?: string; subtotal: string; taxTotal: string; total: string;
  amountPaid: string; balance: string;
  notes: string | null; terms: string | null; voidReason: string | null;
  items?: BackendDocItem[]; createdAt?: string; updatedAt?: string;
}

export interface BackendQuotationView extends Omit<BackendInvoiceView, 'dueDate' | 'amountPaid' | 'balance' | 'quotationId'> {
  validUntil: string | null; convertedInvoiceId?: string | null;
}

export interface BackendBillView extends Omit<BackendInvoiceView, 'dueDate'> {
  supplierBillNo?: string | null; billDate: string; dueDate: string;
}

import type { Bill, Invoice, LineItem, Quotation } from './types';

export function backendItemToLineItem(i: BackendDocItem, idx: number): LineItem {
  return {
    id: i.id ?? `li-${idx}`,
    description: i.description,
    qty: i.quantity,
    unit: i.unit ?? '',
    unitPrice: i.unitPrice,
    vatRate: i.taxRate,
    lineSubtotal: i.lineSubtotal,
    vatAmount: i.lineTax ?? '0.00',
    lineTotal: i.lineTotal,
  };
}

export function lineItemToBackendItem(li: LineItem & { incomeAccountId?: string; expenseAccountId?: string }) {
  return {
    description: li.description,
    quantity: li.qty,
    unit: li.unit || null,
    unitPrice: li.unitPrice,
    taxRate: li.vatRate,
    ...(li.incomeAccountId ? { incomeAccountId: li.incomeAccountId } : {}),
    ...(li.expenseAccountId ? { expenseAccountId: li.expenseAccountId } : {}),
  };
}

const DOC_STATUS_MAP: Record<string, Invoice['status']> = {
  draft: 'draft', posted: 'posted', partially_paid: 'partially_paid',
  paid: 'paid', overdue: 'overdue', void: 'void',
};

function docBase(v: BackendInvoiceView) {
  return {
    companyId: v.companyId,
    number: v.number,
    clientId: v.contactId,
    clientName: v.contactName ?? '',
    projectId: v.projectId ?? '',
    projectName: v.projectName ?? '',
    siteId: v.siteId ?? undefined,
    siteName: v.siteName ?? undefined,
    issueDate: v.issueDate,
    currency: v.currency,
    status: DOC_STATUS_MAP[v.status] ?? 'draft',
    lineItems: (v.items ?? []).map(backendItemToLineItem),
    subtotal: v.subtotal,
    vatTotal: v.taxTotal,
    total: v.total,
    notes: v.notes ?? '',
    terms: v.terms ?? '',
    attachments: [],
    timeline: [],
    voidReason: v.voidReason ?? undefined,
  };
}

export function invoiceViewToInvoice(v: BackendInvoiceView): Invoice {
  return {
    id: v.id,
    ...docBase(v),
    dueDate: v.dueDate,
    paidAmount: v.amountPaid,
    balanceDue: v.balance,
  } as Invoice;
}

// Backend quotation lifecycle draft→sent→accepted→converted doesn't match the
// frontend DocumentStatus model; collapse sent/accepted/converted to 'posted'
// (the state that enables Convert to Invoice) and rejected to 'void'.
const QUOTATION_STATUS_MAP: Record<string, string> = {
  draft: 'draft',
  sent: 'posted',
  accepted: 'posted',
  converted: 'posted',
  rejected: 'void',
};

export function quotationViewToQuotation(v: BackendQuotationView): Quotation {
  const base = docBase(v as unknown as BackendInvoiceView);
  return {
    id: v.id,
    ...base,
    status: (QUOTATION_STATUS_MAP[v.status] ?? base.status) as Quotation['status'],
    validUntil: v.validUntil ?? '',
    convertedInvoiceId: v.convertedInvoiceId ?? undefined,
  } as Quotation;
}

export function billViewToBill(v: BackendBillView): Bill {
  return {
    id: v.id,
    ...docBase(v),
    number: v.number,
    supplierBillNumber: v.supplierBillNo ?? '',
    supplierId: v.contactId,
    supplierName: v.contactName ?? '',
    projectId: v.projectId ?? '',
    projectName: v.projectName ?? '',
    siteId: v.siteId ?? undefined,
    siteName: v.siteName ?? undefined,
    issueDate: v.billDate,
    dueDate: v.dueDate,
    paidAmount: v.amountPaid,
    balanceDue: v.balance,
    receiptAttachment: null,
    attachments: [],
  } as unknown as Bill;
}

// ---------- I5: accounting / banking / payroll ----------

interface BackendJournalLineView {
  id: string;
  accountId: string;
  accountCode?: string | null;
  accountName?: string | null;
  accountType?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  siteId?: string | null;
  siteName?: string | null;
  description?: string | null;
  debit: string;
  credit: string;
}

export interface BackendJournalEntryView {
  id?: string;
  entryId?: string;
  companyId?: string;
  entryNo: string;
  entryDate?: string;
  memo?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  projectId?: string | null;
  siteId?: string | null;
  status?: string;
  reversesEntryId?: string | null;
  reversedById?: string | null;
  createdBy?: string | null;
  createdAt?: unknown;
  lineCount?: number;
  totalDebit?: string;
  totalCredit?: string;
  lines?: BackendJournalLineView[];
}

export function journalViewToJournalEntry(v: BackendJournalEntryView): JournalEntry {
  const status: JournalEntry['status'] =
    v.status === 'posted'
      ? 'posted'
      : v.status === 'reversed'
        ? 'reversed'
        : v.status === 'void'
          ? v.reversedById
            ? 'reversed'
            : 'void'
          : 'draft';
  return {
    id: v.id ?? v.entryId ?? '',
    companyId: v.companyId ?? '',
    number: v.entryNo,
    date: v.entryDate ?? '',
    reference: '',
    memo: v.memo ?? '',
    status,
    reversedByJournalId: v.reversedById ?? undefined,
    lines: (v.lines ?? []).map((l) => ({
      id: l.id,
      accountId: l.accountId,
      accountCode: l.accountCode ?? '',
      accountName: l.accountName ?? '',
      description: l.description ?? '',
      debit: l.debit,
      credit: l.credit,
      projectId: l.projectId ?? undefined,
      projectName: l.projectName ?? undefined,
    })),
    totalDebit: v.totalDebit ?? '0.00',
    totalCredit: v.totalCredit ?? '0.00',
    createdBy: v.createdBy ?? '',
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
  };
}

export interface BackendLedgerLineView {
  id: string;
  entryDate: string;
  entryNo: string;
  memo?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  description?: string | null;
  debit: string;
  credit: string;
  runningBalance: string;
  projectName?: string | null;
  siteName?: string | null;
  contactName?: string | null;
  accountName?: string | null;
}

export function ledgerLineToLedgerRow(l: BackendLedgerLineView): LedgerRow {
  return {
    id: l.id,
    date: l.entryDate,
    sourceType: l.sourceType ?? 'journal',
    sourceId: l.sourceId ?? '',
    sourceNumber: l.entryNo,
    description: l.description ?? l.memo ?? '',
    projectName: l.projectName ?? undefined,
    debit: l.debit,
    credit: l.credit,
    runningBalance: l.runningBalance,
  };
}

export interface BackendBankAccountView {
  id: string;
  companyId: string;
  accountId: string;
  bankName: string;
  accountName: string;
  accountNumber?: string | null;
  currency: string;
  isActive: boolean;
  accountCode?: string | null;
  accountNameLedger?: string | null;
}

export function bankAccountViewToBankAccount(v: BackendBankAccountView): BankAccount {
  return {
    id: v.id,
    companyId: v.companyId,
    name: v.accountName,
    bankName: v.bankName,
    accountNumber: v.accountNumber ?? '',
    currency: v.currency,
    glAccountId: v.accountId,
    ledgerBalance: '0.00',
    statementBalance: '0.00',
    lastReconciledDate: null,
  };
}

export interface BackendTransferView {
  id: string;
  companyId: string;
  number: string;
  transferDate: string;
  fromBankAccountId: string | null;
  toBankAccountId: string | null;
  fromAccountId?: string;
  toAccountId?: string;
  fromName?: string;
  toName?: string;
  amount: string;
  feeAmount?: string;
  reference?: string | null;
  journalEntryId?: string | null;
  status?: string;
}

export function transferViewToBankTransfer(
  v: BackendTransferView,
  names?: Map<string, string>,
): BankTransfer {
  const fromId = v.fromBankAccountId ?? v.fromAccountId ?? '';
  const toId = v.toBankAccountId ?? v.toAccountId ?? '';
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.number,
    date: v.transferDate,
    fromAccountId: fromId,
    fromAccountName: v.fromName || names?.get(fromId) || '',
    toAccountId: toId,
    toAccountName: v.toName || names?.get(toId) || '',
    amount: v.amount,
    reference: v.reference ?? '',
    notes: '',
    status: v.status === 'void' ? 'void' : 'posted',
  };
}

export interface BackendEmployeeView {
  id: string;
  companyId: string;
  employeeNo: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  nidaNo?: string | null;
  tin?: string | null;
  nssfNo?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  employmentType?: string;
  hireDate?: string | null;
  terminationDate?: string | null;
  basicSalary: string;
  bankName?: string | null;
  bankAccount?: string | null;
  projectId?: string | null;
  siteId?: string | null;
  isActive: boolean;
}

export interface BackendPayItemView {
  id: string;
  employeeId: string;
  name: string;
  kind: string;
  amount: string;
  isTaxable: boolean;
  isActive: boolean;
}

export function payItemViewToEmployeePayItem(v: BackendPayItemView): EmployeePayItem {
  return {
    id: v.id,
    name: v.name,
    type: v.kind === 'deduction' ? 'deduction' : 'earning',
    amount: v.amount,
    taxable: v.isTaxable,
  };
}

export function employeeViewToEmployee(v: BackendEmployeeView, payItems: EmployeePayItem[] = []): Employee {
  return {
    id: v.id,
    companyId: v.companyId,
    employeeNo: v.employeeNo,
    fullName: v.fullName,
    roleTitle: v.jobTitle ?? '',
    department: v.department ?? '',
    projectId: v.projectId ?? undefined,
    tin: v.tin ?? '',
    nssfNo: v.nssfNo ?? '',
    bankName: v.bankName ?? '',
    bankAccountNo: v.bankAccount ?? '',
    phone: v.phone ?? '',
    email: v.email ?? '',
    hireDate: v.hireDate ?? '',
    basicSalary: v.basicSalary,
    housingAllowance: '0.00',
    transportAllowance: '0.00',
    active: v.isActive,
    payItems,
  };
}

export interface BackendAdvanceView {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName?: string | null;
  advanceDate: string;
  amount: string;
  recovered: string;
  outstanding: string;
  monthlyRecovery: string;
  status: string;
  paidFromAccountId?: string | null;
  journalEntryId?: string | null;
}

export function advanceViewToSalaryAdvance(v: BackendAdvanceView): SalaryAdvance {
  return {
    id: v.id,
    companyId: v.companyId,
    employeeId: v.employeeId,
    employeeName: v.employeeName ?? '',
    date: v.advanceDate,
    amount: v.amount,
    monthlyRecovery: v.monthlyRecovery,
    recoveredAmount: v.recovered,
    balanceRemaining: v.outstanding,
    reason: '',
    status: v.status === 'recovered' || Number(v.outstanding) <= 0 ? 'recovered' : 'active',
  };
}

export interface BackendPayrollItemView {
  id: string;
  payrollRunId: string;
  employeeId: string;
  employeeNo: string;
  employeeName: string;
  basic: string;
  allowances: string;
  overtime: string;
  gross: string;
  nssfEmployee: string;
  taxableIncome?: string;
  paye: string;
  otherDeductions: string;
  advanceRecovery: string;
  netPay: string;
  nssfEmployer: string;
  sdl: string;
  wcf: string;
  projectId?: string | null;
  siteId?: string | null;
  projectName?: string | null;
  siteName?: string | null;
  notes?: string | null;
}

export interface BackendPayrollRunView {
  id: string;
  companyId: string;
  number: string;
  periodYear: number;
  periodMonth: number;
  payDate: string;
  status: string;
  grossTotal: string;
  payeTotal: string;
  nssfEmployeeTotal: string;
  nssfEmployerTotal: string;
  sdlTotal: string;
  wcfTotal: string;
  advanceRecovered: string;
  netTotal: string;
  journalEntryId?: string | null;
  approvedBy?: string | null;
  approvedAt?: unknown;
  createdBy?: string | null;
  createdAt?: unknown;
  itemCount?: number;
  items?: BackendPayrollItemView[];
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function payrollItemViewToPayrollLine(v: BackendPayrollItemView): PayrollLine {
  return {
    id: v.id,
    employeeId: v.employeeId,
    employeeNo: v.employeeNo,
    employeeName: v.employeeName,
    roleTitle: v.projectName ?? v.siteName ?? '',
    basicSalary: v.basic,
    allowances: v.allowances,
    overtime: v.overtime,
    grossPay: v.gross,
    nssfEmployee: v.nssfEmployee,
    nssfEmployer: v.nssfEmployer,
    paye: v.paye,
    sdl: v.sdl,
    wcf: v.wcf,
    advanceRecovery: v.advanceRecovery,
    otherDeductions: v.otherDeductions,
    netPay: v.netPay,
  };
}

export function payrollRunViewToPayrollRun(v: BackendPayrollRunView): PayrollRun {
  const year = v.periodYear;
  const month = v.periodMonth;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.number,
    periodLabel: `${MONTH_NAMES[month - 1] ?? ''} ${year}`.trim(),
    periodStart: `${year}-${mm}-01`,
    periodEnd: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    payDate: v.payDate,
    status:
      v.status === 'approved' ? 'approved' : v.status === 'paid' ? 'paid' : v.status === 'void' ? 'void' : 'draft',
    approvedBy: v.approvedBy ?? undefined,
    approvedAt: typeof v.approvedAt === 'string' ? v.approvedAt : undefined,
    paidAt: undefined,
    lines: (v.items ?? []).map(payrollItemViewToPayrollLine),
    totalGross: v.grossTotal,
    totalNssfEmployee: v.nssfEmployeeTotal,
    totalPaye: v.payeTotal,
    totalAdvanceRecovery: v.advanceRecovered,
    totalNet: v.netTotal,
    totalSdl: v.sdlTotal,
    totalWcf: v.wcfTotal,
    itemCount: v.itemCount,
  };
}

export interface BackendRecSummary {
  id: string;
  companyId: string;
  bankAccountId: string;
  statementId?: string | null;
  asOfDate: string;
  statementBalance: string;
  bookBalance: string;
  difference: string;
  status: string;
  clearedBalance?: string;
  counts?: {
    matchedItems: number;
    unmatchedStatementLines: number;
    outstandingLedgerLines: number;
  };
  completedBy?: string | null;
  completedAt?: unknown;
  createdBy?: string | null;
  createdAt?: unknown;
}

export interface BackendStatementLineView {
  id: string;
  companyId: string;
  statementId: string;
  bankAccountId: string;
  txnDate: string;
  description?: string | null;
  reference?: string | null;
  amount: string;
  status: string;
  matchedJournalLineId?: string | null;
  matchedEntryNo?: string | null;
  matchedDescription?: string | null;
}

export function statementLineViewToBankStatementLine(v: BackendStatementLineView): BankStatementLine {
  return {
    id: v.id,
    bankAccountId: v.bankAccountId,
    date: v.txnDate,
    description: v.description ?? '',
    reference: v.reference ?? '',
    amount: v.amount,
    cleared: v.status === 'matched',
    matchedLedgerTxId: v.matchedJournalLineId ?? undefined,
    confidence: undefined,
  };
}

export interface BackendReconItemView {
  id: string;
  journalLineId: string;
  statementLineId?: string | null;
  entryNo?: string;
  entryDate?: string;
  entryDescription?: string | null;
  debit: string;
  credit: string;
  statementDate?: string | null;
  statementDescription?: string | null;
  statementAmount?: string | null;
}

export interface BackendOutstandingLineView {
  journalLineId: string;
  entryNo: string;
  entryDate: string;
  description?: string | null;
  debit: string;
  credit: string;
  signedAmount: string;
}

export function outstandingLineToLedgerTx(v: BackendOutstandingLineView): LedgerTransactionForRecon {
  return {
    id: v.journalLineId,
    bankAccountId: '',
    date: v.entryDate,
    description: v.description ?? '',
    reference: v.entryNo,
    amount: v.signedAmount,
    cleared: false,
  };
}

export function recItemToClearedLedgerTx(
  v: BackendReconItemView,
  bankAccountId: string,
): LedgerTransactionForRecon | null {
  if (!v.statementLineId) return null;
  const signed = (Number(v.debit) - Number(v.credit)).toFixed(2);
  return {
    id: v.journalLineId,
    bankAccountId,
    date: v.entryDate ?? '',
    description: v.entryDescription ?? '',
    reference: v.entryNo ?? '',
    amount: signed,
    cleared: true,
    matchedStatementLineId: v.statementLineId,
    reconItemId: v.id,
  };
}
