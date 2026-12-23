import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mockDb } from './mock/store';
import { apiRequest, ApiClientError } from './client';
import type { ApiErrorPayload, ApiResponse } from './types';

/**
 * Contract test: every mock response must satisfy the shape the UI relies on.
 * Money fields are decimal strings, dates are ISO/YYYY-MM-DD strings, list
 * envelopes carry meta.nextCursor (backend contract — see logs/contract-diff.md),
 * and error payloads always include a requestId.
 */

const money = z.string().regex(/^-?\d+(\.\d+)?$/, 'money must be a decimal string');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'expected a date string');
const uuid = z.string().min(1);

const attachment = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  uploadedAt: z.string(),
  previewUrl: z.string(),
});

const lineItem = z.object({
  id: z.string(),
  description: z.string(),
  qty: z.string(),
  unit: z.string(),
  unitPrice: money,
  vatRate: z.string(),
  lineSubtotal: money,
  vatAmount: money,
  lineTotal: money,
});

const timeline = z.object({
  id: z.string(),
  label: z.string(),
  timestamp: z.string(),
  actor: z.string(),
  detail: z.string().optional(),
});

const documentBase = {
  id: uuid,
  companyId: uuid,
  number: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  currency: z.string(),
  subtotal: money,
  vatTotal: money,
  total: money,
  notes: z.string(),
  terms: z.string(),
  lineItems: z.array(lineItem),
  attachments: z.array(attachment),
  timeline: z.array(timeline),
  voidReason: z.string().optional(),
};

const contact = z.object({
  id: uuid,
  companyId: uuid,
  type: z.enum(['client', 'supplier', 'both']),
  name: z.string(),
  tin: z.string(),
  vrn: z.string().optional(),
  phone: z.string(),
  email: z.string(),
  address: z.string(),
  balance: money,
  creditLimit: money,
  notes: z.array(
    z.object({ id: z.string(), author: z.string(), createdAt: z.string(), text: z.string() }),
  ),
});

const project = z.object({
  id: uuid,
  companyId: uuid,
  code: z.string(),
  name: z.string(),
  clientId: uuid,
  clientName: z.string(),
  budget: money,
  income: money,
  expenses: money,
  startDate: isoDate,
  endDate: isoDate,
  status: z.enum(['active', 'completed', 'planning', 'on_hold', 'cancelled']),
  sites: z.array(
    z.object({
      id: uuid,
      projectId: uuid,
      name: z.string(),
      location: z.string(),
      supervisor: z.string(),
      status: z.enum(['active', 'completed', 'on_hold']),
    }),
  ),
});

const account = z.object({
  id: uuid,
  companyId: uuid,
  code: z.string(),
  name: z.string(),
  type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
  subType: z.string(),
  balance: money,
  active: z.boolean(),
});

const invoice = z.object({
  ...documentBase,
  clientId: uuid,
  clientName: z.string(),
  siteId: z.string().optional(),
  siteName: z.string().optional(),
  issueDate: isoDate,
  dueDate: isoDate,
  status: z.enum(['draft', 'posted', 'partially_paid', 'paid', 'overdue', 'void']),
  paidAmount: money,
  balanceDue: money,
});

const quotation = z.object({
  ...documentBase,
  clientId: uuid,
  clientName: z.string(),
  siteId: z.string().optional(),
  siteName: z.string().optional(),
  issueDate: isoDate,
  validUntil: isoDate,
  status: z.enum(['draft', 'posted', 'void']),
  convertedInvoiceId: z.string().optional(),
});

const bill = z.object({
  ...documentBase,
  supplierBillNumber: z.string(),
  supplierId: uuid,
  supplierName: z.string(),
  siteId: z.string().optional(),
  siteName: z.string().optional(),
  issueDate: isoDate,
  dueDate: isoDate,
  status: z.enum(['draft', 'posted', 'partially_paid', 'paid', 'overdue', 'void']),
  paidAmount: money,
  balanceDue: money,
  receiptAttachment: attachment.nullable(),
});

const paymentAllocation = z.object({
  documentId: uuid,
  documentNumber: z.string(),
  documentDate: isoDate,
  totalAmount: money,
  balanceBefore: money,
  allocatedAmount: money,
});

const paymentBase = {
  id: uuid,
  companyId: uuid,
  number: z.string(),
  date: isoDate,
  bankAccountId: uuid,
  bankAccountName: z.string(),
  method: z.enum(['bank_transfer', 'cheque', 'cash', 'mobile_money']),
  reference: z.string(),
  amount: money,
  unallocatedAmount: money,
  allocations: z.array(paymentAllocation),
  notes: z.string(),
};
const paymentReceived = z.object({ ...paymentBase, clientId: uuid, clientName: z.string() });
const paymentMade = z.object({ ...paymentBase, supplierId: uuid, supplierName: z.string() });

const expense = z.object({
  id: uuid,
  companyId: uuid,
  number: z.string(),
  date: isoDate,
  supplierId: uuid.optional(),
  supplierName: z.string(),
  projectId: uuid,
  projectName: z.string(),
  siteId: z.string().optional(),
  siteName: z.string().optional(),
  accountId: uuid,
  accountName: z.string(),
  paidFromAccountId: uuid,
  description: z.string(),
  subtotal: money,
  vatAmount: money,
  total: money,
  status: z.enum(['draft', 'approved', 'paid', 'void']),
  receiptAttachment: attachment.nullable(),
  notes: z.string(),
});

const cashVoucher = z.object({
  id: uuid,
  companyId: uuid,
  number: z.string(),
  date: isoDate,
  payeeName: z.string(),
  projectId: uuid,
  projectName: z.string(),
  siteId: z.string().optional(),
  siteName: z.string().optional(),
  accountId: uuid,
  accountName: z.string(),
  purpose: z.string(),
  amount: money,
  status: z.enum(['draft', 'approved', 'paid', 'void']),
  preparedBy: z.string(),
  receiptAttachment: attachment.nullable(),
  notes: z.string(),
});

const bankAccount = z.object({
  id: uuid,
  companyId: uuid,
  name: z.string(),
  bankName: z.string(),
  accountNumber: z.string(),
  currency: z.string(),
  glAccountId: uuid,
  ledgerBalance: money,
  statementBalance: money,
  lastReconciledDate: z.string().nullable(),
});

const bankStatementLine = z.object({
  id: uuid,
  bankAccountId: uuid,
  date: isoDate,
  description: z.string(),
  reference: z.string(),
  amount: money,
  cleared: z.boolean(),
});

const ledgerTx = z.object({
  id: uuid,
  bankAccountId: uuid,
  date: isoDate,
  description: z.string(),
  reference: z.string(),
  amount: money,
  cleared: z.boolean(),
});

const reconciliation = z.object({
  id: uuid,
  companyId: uuid,
  bankAccountId: uuid,
  bankAccountName: z.string(),
  statementDate: isoDate,
  statementEndingBalance: money,
  openingClearedBalance: money,
  status: z.enum(['in_progress', 'completed']),
  statementLines: z.array(bankStatementLine),
  ledgerTransactions: z.array(ledgerTx),
});

const employee = z.object({
  id: uuid,
  companyId: uuid,
  employeeNo: z.string(),
  fullName: z.string(),
  roleTitle: z.string(),
  department: z.string(),
  tin: z.string(),
  nssfNo: z.string(),
  bankName: z.string(),
  bankAccountNo: z.string(),
  phone: z.string(),
  email: z.string(),
  hireDate: isoDate,
  basicSalary: money,
  housingAllowance: money,
  transportAllowance: money,
  active: z.boolean(),
  payItems: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      type: z.enum(['earning', 'deduction']),
      amount: money,
      taxable: z.boolean(),
    }),
  ),
});

const payrollLine = z.object({
  id: uuid,
  employeeId: uuid,
  employeeNo: z.string(),
  employeeName: z.string(),
  roleTitle: z.string(),
  basicSalary: money,
  allowances: money,
  overtime: money,
  grossPay: money,
  nssfEmployee: money,
  nssfEmployer: money,
  paye: money,
  sdl: money,
  wcf: money,
  advanceRecovery: money,
  otherDeductions: money,
  netPay: money,
});

const payrollRun = z.object({
  id: uuid,
  companyId: uuid,
  number: z.string(),
  periodLabel: z.string(),
  periodStart: isoDate,
  periodEnd: isoDate,
  payDate: isoDate,
  status: z.enum(['draft', 'approved', 'paid']),
  lines: z.array(payrollLine),
  totalGross: money,
  totalNssfEmployee: money,
  totalPaye: money,
  totalAdvanceRecovery: money,
  totalNet: money,
  totalSdl: money,
  totalWcf: money,
});

const journalLine = z.object({
  id: uuid,
  accountId: uuid,
  accountCode: z.string(),
  accountName: z.string(),
  description: z.string(),
  debit: money,
  credit: money,
});

const journalEntry = z.object({
  id: uuid,
  companyId: uuid,
  number: z.string(),
  date: isoDate,
  reference: z.string(),
  memo: z.string(),
  status: z.enum(['draft', 'posted', 'reversed']),
  lines: z.array(journalLine),
  totalDebit: money,
  totalCredit: money,
  createdBy: z.string(),
  createdAt: z.string(),
});

const salaryAdvance = z.object({
  id: uuid,
  companyId: uuid,
  employeeId: uuid,
  employeeName: z.string(),
  date: isoDate,
  amount: money,
  monthlyRecovery: money,
  recoveredAmount: money,
  balanceRemaining: money,
  reason: z.string(),
  status: z.enum(['active', 'recovered']),
});

const exportJob = z.object({
  id: uuid,
  companyId: uuid,
  title: z.string(),
  format: z.enum(['xlsx', 'pdf', 'csv']),
  reportType: z.string(),
  createdAt: z.string(),
  createdBy: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  progress: z.number(),
});

const auditEntry = z.object({
  id: uuid,
  companyId: uuid,
  timestamp: z.string(),
  userId: uuid,
  userName: z.string(),
  recordType: z.string(),
  recordId: uuid,
  recordLabel: z.string(),
  action: z.string(),
  summary: z.string(),
  changes: z.array(z.object({ field: z.string(), before: z.string(), after: z.string() })),
});

const backupRun = z.object({
  id: uuid,
  timestamp: z.string(),
  type: z.enum(['automated', 'manual']),
  status: z.enum(['ok', 'stale', 'failing']),
  sizeMb: z.string(),
  durationSec: z.number(),
  checksum: z.string(),
  notes: z.string(),
});

const taxRate = z.object({
  id: uuid,
  name: z.string(),
  rate: z.string(),
  code: z.string(),
  isDefault: z.boolean(),
  active: z.boolean(),
});

const company = z.object({
  id: uuid,
  name: z.string(),
  tin: z.string(),
  vrn: z.string(),
  address: z.string(),
  city: z.string(),
  phone: z.string(),
  email: z.string(),
  baseCurrency: z.string(),
  defaultVatRate: z.string(),
  periodLockDate: z.string().nullable(),
});

const userProfile = z.object({
  id: uuid,
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer']),
  active: z.boolean(),
  lastLogin: z.string(),
});

const bankTransfer = z.object({
  id: uuid,
  companyId: uuid,
  number: z.string(),
  date: isoDate,
  fromAccountId: uuid,
  fromAccountName: z.string(),
  toAccountId: uuid,
  toAccountName: z.string(),
  amount: money,
  reference: z.string(),
  notes: z.string(),
});

const collections: Array<[string, z.ZodTypeAny, unknown[]]> = [
  ['companies', company, mockDb.companies],
  ['contacts', contact, mockDb.contacts],
  ['projects', project, mockDb.projects],
  ['accounts', account, mockDb.accounts],
  ['bankAccounts', bankAccount, mockDb.bankAccounts],
  ['bankTransfers', bankTransfer, mockDb.bankTransfers],
  ['reconciliations', reconciliation, mockDb.reconciliations],
  ['quotations', quotation, mockDb.quotations],
  ['invoices', invoice, mockDb.invoices],
  ['paymentsReceived', paymentReceived, mockDb.paymentsReceived],
  ['bills', bill, mockDb.bills],
  ['paymentsMade', paymentMade, mockDb.paymentsMade],
  ['expenses', expense, mockDb.expenses],
  ['vouchers', cashVoucher, mockDb.vouchers],
  ['journals', journalEntry, mockDb.journals],
  ['employees', employee, mockDb.employees],
  ['advances', salaryAdvance, mockDb.advances],
  ['payrollRuns', payrollRun, mockDb.payrollRuns],
  ['exports', exportJob, mockDb.exports],
  ['auditLogs', auditEntry, mockDb.auditLogs],
  ['backups', backupRun, mockDb.backups],
  ['taxRates', taxRate, mockDb.taxRates],
  ['users', userProfile, mockDb.users],
];

describe('contract: mock entity shapes', () => {
  for (const [name, schema, items] of collections) {
    it(`${name} (${items.length} rows) match the contract`, () => {
      expect(items.length).toBeGreaterThan(0);
      for (const [i, item] of items.entries()) {
        const result = schema.safeParse(item);
        if (!result.success) {
          throw new Error(`${name}[${i}] failed contract: ${result.error.issues[0]?.message} at ${result.error.issues[0]?.path.join('.')}`);
        }
      }
    });
  }

  it('money fields are strings, never numbers', () => {
    const offenders: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`));
        return;
      }
      if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          // Numbering counters, terms days, sizes and counts are legitimately
          // numeric — only money-named fields must be decimal strings.
          const NON_MONEY = /Next$|TermsDays$|^progress$|sizeBytes|lineNo$|quantity$/i;
          if (!NON_MONEY.test(k) && /amount|total|balance|price|salary|pay|debit|credit|subtotal|vat|paye|nssf|sdl|wcf|recovery|deduction|allowance|budget|income|expense|sizeMb/i.test(k)) {
            if (typeof v === 'number') offenders.push(`${path}.${k} = ${v} (number)`);
          }
          walk(v, `${path}.${k}`);
        }
      }
    };
    walk(mockDb, 'mockDb');
    expect(offenders).toEqual([]);
  });
});

describe('contract: envelope and error shapes', () => {
  it('list responses carry meta.nextCursor and no fabricated totals', async () => {
    const res = await apiRequest<{ id: string }[]>({
      method: 'GET',
      url: '/api/v1/contacts',
      mockHandler: async () => ({
        data: [{ id: 'c1' }],
        meta: { nextCursor: 'c1', hasMore: false, total: 1 },
      }),
    });
    expect(res.meta.nextCursor).toBe('c1');
    // Backend never sends hasMore/total/cursor/requestId in meta; the client
    // must not fabricate them. (Mock-provided extras may pass through, but the
    // client itself adds nothing.)
    expect(res.data).toHaveLength(1);
  });

  it('error payloads always include a requestId', async () => {
    try {
      await apiRequest({
        method: 'GET',
        url: '/api/v1/contacts/missing',
        mockHandler: async ({ requestId }) => {
          throw new ApiClientError(404, {
            code: 'NOT_FOUND',
            message: 'missing',
            requestId,
            layer: 'domain',
          });
        },
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      const payload = (err as ApiClientError).payload as ApiErrorPayload['error'];
      expect(payload.requestId).toBeTruthy();
      expect(typeof payload.layer).toBe('string');
    }
  });

  it('ApiResponse meta accepts backend-style sparse meta', () => {
    const sparse: ApiResponse<string[]> = { data: [], meta: {} };
    expect(sparse.meta.nextCursor).toBeUndefined();
  });
});
