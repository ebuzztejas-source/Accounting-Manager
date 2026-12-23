import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx } from '../../db.js';
import { getStorage } from '../../lib/storage.js';
import { parseDate, requireUuid, round2 } from '../sales/common.js';
import { getCompany, type CompanyView } from '../companies/companies.service.js';
import {
  profitLoss,
  balanceSheet,
  vatReport,
  ageingReceivables,
  ageingPayables,
} from '../reports/reports.service.js';
import { trialBalance } from '../ledger/ledger.service.js';
import { payrollRegister, statutoryReport, getPayslip, type PayrollItemView } from '../payroll/payroll.service.js';
import { getInvoice } from '../invoices/invoices.service.js';
import { getBill } from '../bills/bills.service.js';
import { getQuotation } from '../quotations/quotations.service.js';
import { getVoucher } from '../vouchers/vouchers.service.js';
import { getExpense } from '../expenses/expenses.service.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import { tableToXlsx, exportFileName } from './xlsx.js';
import { renderReportPdf, renderDocumentPdf, renderInvoicePdf, renderVoucherPdf, money, type DocSpec, type DocLine, type InvoicePdfSpec, type VoucherPdfSpec } from './pdf.js';
import type { CompanyProfile, TableColumn, TableData } from './types.js';

const d = (value: unknown) => new Decimal(String(value ?? 0));
const JOB_ROW_THRESHOLD = 5000;
const DOWNLOAD_TTL = 600;

const LIST_TYPES = new Set([
  'invoices', 'bills', 'quotations', 'expenses', 'payments', 'journal',
  'ledger-account', 'ledger-contact', 'cash-vouchers', 'payroll-runs',
]);
const REPORT_TYPES = new Set([
  'profit-loss', 'balance-sheet', 'trial-balance', 'vat',
  'ageing-receivables', 'ageing-payables',
  'payroll-register', 'payroll-statutory',
]);
export const EXPORT_TYPES = new Set([...LIST_TYPES, ...REPORT_TYPES]);

const DATE_RANGE_TYPES = new Set(['profit-loss', 'vat']);
const AS_OF_TYPES = new Set([
  'balance-sheet', 'trial-balance', 'ageing-receivables', 'ageing-payables',
]);

function companyProfile(company: CompanyView): CompanyProfile {
  return {
    name: company.name,
    legalName: company.legalName,
    tin: company.tin,
    vrn: company.vrn,
    address: company.address,
    city: company.city,
    phone: company.phone,
    email: company.email,
    logoKey: company.logoKey,
    letterheadKey: company.letterheadKey,
    baseCurrency: company.baseCurrency,
  };
}

// ---------------- Table builders ----------------

const moneyCol = (key: string, label: string): TableColumn => ({ key, label, type: 'money' });
const textCol = (key: string, label: string): TableColumn => ({ key, label, type: 'text' });
const dateCol = (key: string, label: string): TableColumn => ({ key, label, type: 'date' });

interface ListParams {
  status?: string | undefined;
  contactId?: string | undefined;
  projectId?: string | undefined;
  siteId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  accountId?: string | undefined;
  direction?: string | undefined;
}

function parseListParams(params: Record<string, unknown>): ListParams {
  const out: ListParams = {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  out.status = str(params.status);
  out.contactId = params.contactId || params.contact_id ? String(params.contactId ?? params.contact_id) : undefined;
  out.projectId = params.projectId || params.project_id ? String(params.projectId ?? params.project_id) : undefined;
  out.siteId = params.siteId || params.site_id ? String(params.siteId ?? params.site_id) : undefined;
  out.from = params.from ? parseDate(params.from, 'from') : undefined;
  out.to = params.to ? parseDate(params.to, 'to') : undefined;
  out.q = str(params.q);
  out.accountId = params.accountId || params.account_id ? String(params.accountId ?? params.account_id) : undefined;
  out.direction = str(params.direction);
  return out;
}

async function buildListTable(
  companyId: string,
  type: string,
  p: ListParams,
): Promise<TableData> {
  switch (type) {
    case 'invoices': {
      const rows = await query<Record<string, unknown>>(
        `SELECT i.number, c.name AS contact, c.tin AS "contactTin",
                i.issue_date::text AS "issueDate", i.due_date::text AS "dueDate",
                i.status, i.currency, i.subtotal::text, i.tax_total::text AS "taxTotal",
                i.total::text, i.amount_paid::text AS "amountPaid",
                (i.total - i.amount_paid)::text AS balance,
                pr.name AS project, s.name AS site
           FROM invoices i
           JOIN contacts c ON c.id = i.contact_id
           LEFT JOIN projects pr ON pr.id = i.project_id
           LEFT JOIN sites s ON s.id = i.site_id
          WHERE i.company_id = $1
            AND ($2::text IS NULL OR i.status = $2)
            AND ($3::uuid IS NULL OR i.contact_id = $3)
            AND ($4::uuid IS NULL OR i.project_id = $4)
            AND ($5::uuid IS NULL OR i.site_id = $5)
            AND ($6::date IS NULL OR i.issue_date >= $6)
            AND ($7::date IS NULL OR i.issue_date <= $7)
            AND ($8::text IS NULL OR i.number ILIKE '%' || $8 || '%')
          ORDER BY i.issue_date, i.number`,
        [companyId, p.status ?? null, p.contactId ?? null, p.projectId ?? null, p.siteId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Invoices', title: 'Invoices',
        columns: [
          textCol('number', 'Invoice'), textCol('contact', 'Client'), textCol('contactTin', 'Client TIN'),
          dateCol('issueDate', 'Issue date'), dateCol('dueDate', 'Due date'), textCol('status', 'Status'),
          textCol('currency', 'CCY'), moneyCol('subtotal', 'Subtotal'), moneyCol('taxTotal', 'VAT'),
          moneyCol('total', 'Total'), moneyCol('amountPaid', 'Paid'), moneyCol('balance', 'Balance'),
          textCol('project', 'Project'), textCol('site', 'Site'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['subtotal', 'taxTotal', 'total', 'amountPaid', 'balance'], 'TOTAL'),
      };
    }
    case 'bills': {
      const rows = await query<Record<string, unknown>>(
        `SELECT b.number, b.supplier_bill_no AS "supplierBillNo", c.name AS supplier,
                b.bill_date::text AS "billDate", b.due_date::text AS "dueDate",
                b.status, b.currency, b.subtotal::text, b.tax_total::text AS "taxTotal",
                b.total::text, b.amount_paid::text AS "amountPaid",
                (b.total - b.amount_paid)::text AS balance,
                pr.name AS project, s.name AS site
           FROM bills b
           JOIN contacts c ON c.id = b.contact_id
           LEFT JOIN projects pr ON pr.id = b.project_id
           LEFT JOIN sites s ON s.id = b.site_id
          WHERE b.company_id = $1
            AND ($2::text IS NULL OR b.status = $2)
            AND ($3::uuid IS NULL OR b.contact_id = $3)
            AND ($4::uuid IS NULL OR b.project_id = $4)
            AND ($5::uuid IS NULL OR b.site_id = $5)
            AND ($6::date IS NULL OR b.bill_date >= $6)
            AND ($7::date IS NULL OR b.bill_date <= $7)
            AND ($8::text IS NULL OR (b.number ILIKE '%' || $8 || '%' OR b.supplier_bill_no ILIKE '%' || $8 || '%'))
          ORDER BY b.bill_date, b.number`,
        [companyId, p.status ?? null, p.contactId ?? null, p.projectId ?? null, p.siteId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Bills', title: 'Bills',
        columns: [
          textCol('number', 'Bill'), textCol('supplierBillNo', 'Supplier bill no'), textCol('supplier', 'Supplier'),
          dateCol('billDate', 'Bill date'), dateCol('dueDate', 'Due date'), textCol('status', 'Status'),
          textCol('currency', 'CCY'), moneyCol('subtotal', 'Subtotal'), moneyCol('taxTotal', 'VAT'),
          moneyCol('total', 'Total'), moneyCol('amountPaid', 'Paid'), moneyCol('balance', 'Balance'),
          textCol('project', 'Project'), textCol('site', 'Site'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['subtotal', 'taxTotal', 'total', 'amountPaid', 'balance'], 'TOTAL'),
      };
    }
    case 'quotations': {
      const rows = await query<Record<string, unknown>>(
        `SELECT q.number, c.name AS contact, q.issue_date::text AS "issueDate",
                q.valid_until::text AS "validUntil", q.status, q.currency,
                q.subtotal::text, q.tax_total::text AS "taxTotal", q.total::text,
                pr.name AS project, s.name AS site
           FROM quotations q
           JOIN contacts c ON c.id = q.contact_id
           LEFT JOIN projects pr ON pr.id = q.project_id
           LEFT JOIN sites s ON s.id = q.site_id
          WHERE q.company_id = $1
            AND ($2::text IS NULL OR q.status = $2)
            AND ($3::uuid IS NULL OR q.contact_id = $3)
            AND ($4::uuid IS NULL OR q.project_id = $4)
            AND ($5::uuid IS NULL OR q.site_id = $5)
            AND ($6::date IS NULL OR q.issue_date >= $6)
            AND ($7::date IS NULL OR q.issue_date <= $7)
            AND ($8::text IS NULL OR q.number ILIKE '%' || $8 || '%')
          ORDER BY q.issue_date, q.number`,
        [companyId, p.status ?? null, p.contactId ?? null, p.projectId ?? null, p.siteId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Quotations', title: 'Quotations',
        columns: [
          textCol('number', 'Quotation'), textCol('contact', 'Client'),
          dateCol('issueDate', 'Issue date'), dateCol('validUntil', 'Valid until'),
          textCol('status', 'Status'), textCol('currency', 'CCY'),
          moneyCol('subtotal', 'Subtotal'), moneyCol('taxTotal', 'VAT'), moneyCol('total', 'Total'),
          textCol('project', 'Project'), textCol('site', 'Site'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['subtotal', 'taxTotal', 'total'], 'TOTAL'),
      };
    }
    case 'expenses': {
      const rows = await query<Record<string, unknown>>(
        `SELECT e.number, e.expense_date::text AS "expenseDate",
                COALESCE(pc.name, e.payee_name) AS payee,
                ea.name AS "expenseAccount", pa.name AS "paidFromAccount",
                e.amount::text, e.tax_amount::text AS "taxAmount", e.total::text,
                e.vat_treatment AS "vatTreatment",
                e.method, e.reference, e.status, pr.name AS project, s.name AS site
           FROM expenses e
           LEFT JOIN contacts pc ON pc.id = e.payee_contact_id
           LEFT JOIN accounts ea ON ea.id = e.expense_account_id
           LEFT JOIN accounts pa ON pa.id = e.paid_from_account_id
           LEFT JOIN projects pr ON pr.id = e.project_id
           LEFT JOIN sites s ON s.id = e.site_id
          WHERE e.company_id = $1
            AND ($2::text IS NULL OR e.status = $2)
            AND ($3::uuid IS NULL OR e.payee_contact_id = $3)
            AND ($4::uuid IS NULL OR e.project_id = $4)
            AND ($5::uuid IS NULL OR e.site_id = $5)
            AND ($6::date IS NULL OR e.expense_date >= $6)
            AND ($7::date IS NULL OR e.expense_date <= $7)
            AND ($8::text IS NULL OR (e.number ILIKE '%' || $8 || '%' OR e.payee_name ILIKE '%' || $8 || '%' OR e.reference ILIKE '%' || $8 || '%'))
          ORDER BY e.expense_date, e.number`,
        [companyId, p.status ?? null, p.contactId ?? null, p.projectId ?? null, p.siteId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Expenses', title: 'Expenses',
        columns: [
          textCol('number', 'Expense'), dateCol('expenseDate', 'Date'), textCol('payee', 'Payee'),
          textCol('expenseAccount', 'Account'), textCol('paidFromAccount', 'Paid from'),
          moneyCol('amount', 'Net'), moneyCol('taxAmount', 'VAT'), moneyCol('total', 'Total'),
          textCol('vatTreatment', 'VAT Treatment'),
          textCol('method', 'Method'), textCol('reference', 'Reference'), textCol('status', 'Status'),
          textCol('project', 'Project'), textCol('site', 'Site'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['amount', 'taxAmount', 'total'], 'TOTAL'),
      };
    }
    case 'cash-vouchers': {
      const rows = await query<Record<string, unknown>>(
        `SELECT v.voucher_no AS "voucherNo", v.voucher_date::text AS "voucherDate",
                v.payee_name AS payee, v.purpose, v.amount::text,
                pr.name AS project, s.name AS site, v.status,
                COALESCE(cr.full_name, cr.email) AS "preparedBy",
                COALESCE(ap.full_name, ap.email) AS "approvedBy",
                v.approved_at::text AS "approvedAt",
                v.created_at::text AS "createdAt"
           FROM cash_vouchers v
           LEFT JOIN projects pr ON pr.id = v.project_id
           LEFT JOIN sites s ON s.id = v.site_id
           LEFT JOIN users cr ON cr.id = v.created_by
           LEFT JOIN users ap ON ap.id = v.approved_by
          WHERE v.company_id = $1
            AND ($2::text IS NULL OR v.status = $2)
            AND ($3::uuid IS NULL OR v.project_id = $3)
            AND ($4::uuid IS NULL OR v.site_id = $4)
            AND ($5::date IS NULL OR v.voucher_date >= $5)
            AND ($6::date IS NULL OR v.voucher_date <= $6)
            AND ($7::text IS NULL OR (v.voucher_no ILIKE '%' || $7 || '%' OR v.payee_name ILIKE '%' || $7 || '%' OR v.purpose ILIKE '%' || $7 || '%'))
          ORDER BY v.voucher_date DESC, v.voucher_no`,
        [companyId, p.status ?? null, p.projectId ?? null, p.siteId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Cash Vouchers', title: 'Cash Vouchers & Approvals',
        columns: [
          textCol('voucherNo', 'Voucher'), dateCol('voucherDate', 'Date'), textCol('payee', 'Payee'),
          textCol('purpose', 'Purpose'), textCol('project', 'Project'), textCol('site', 'Site'),
          moneyCol('amount', 'Amount'), textCol('status', 'Status'),
          textCol('preparedBy', 'Prepared By'), textCol('approvedBy', 'Approved By'),
          textCol('approvedAt', 'Approved At'), textCol('createdAt', 'Submitted At'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['amount'], 'TOTAL'),
      };
    }
    case 'payroll-runs': {
      const rows = await query<Record<string, unknown>>(
        `SELECT r.number,
                r.period_year || '-' || lpad(r.period_month::text, 2, '0') AS period,
                r.pay_date::text AS "payDate", r.status,
                r.gross_total::text AS "grossTotal", r.net_total::text AS "netTotal",
                COALESCE(ap.full_name, ap.email) AS "approvedBy",
                r.approved_at::text AS "approvedAt",
                COALESCE(cr.full_name, cr.email) AS "createdBy",
                r.created_at::text AS "createdAt"
           FROM payroll_runs r
           LEFT JOIN users ap ON ap.id = r.approved_by
           LEFT JOIN users cr ON cr.id = r.created_by
          WHERE r.company_id = $1
            AND ($2::text IS NULL OR r.status = $2)
            AND ($3::date IS NULL OR r.pay_date >= $3)
            AND ($4::date IS NULL OR r.pay_date <= $4)
            AND ($5::text IS NULL OR r.number ILIKE '%' || $5 || '%')
          ORDER BY r.pay_date DESC, r.number`,
        [companyId, p.status ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Payroll Runs', title: 'Payroll Runs & Approvals',
        columns: [
          textCol('number', 'Run'), textCol('period', 'Period'), dateCol('payDate', 'Pay Date'),
          textCol('status', 'Status'), moneyCol('grossTotal', 'Gross'), moneyCol('netTotal', 'Net Pay'),
          textCol('createdBy', 'Created By'), textCol('approvedBy', 'Approved By'),
          textCol('approvedAt', 'Approved At'), textCol('createdAt', 'Submitted At'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['grossTotal', 'netTotal'], 'TOTAL'),
      };
    }
    case 'payments': {
      const direction = p.direction === 'paid' ? 'paid' : 'received';
      const rows = await query<Record<string, unknown>>(
        `SELECT p.number, p.payment_date::text AS "paymentDate", p.direction,
                c.name AS contact, a.name AS account, p.amount::text, p.method,
                p.reference, p.status
           FROM payments p
           JOIN contacts c ON c.id = p.contact_id
           JOIN accounts a ON a.id = p.account_id
          WHERE p.company_id = $1 AND p.direction = $2
            AND ($3::text IS NULL OR p.status = $3)
            AND ($4::uuid IS NULL OR p.contact_id = $4)
            AND ($5::date IS NULL OR p.payment_date >= $5)
            AND ($6::date IS NULL OR p.payment_date <= $6)
            AND ($7::text IS NULL OR (p.number ILIKE '%' || $7 || '%' OR p.reference ILIKE '%' || $7 || '%'))
          ORDER BY p.payment_date, p.number`,
        [companyId, direction, p.status ?? null, p.contactId ?? null, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Payments', title: `Payments (${direction})`,
        columns: [
          textCol('number', 'Payment'), dateCol('paymentDate', 'Date'), textCol('direction', 'Direction'),
          textCol('contact', 'Contact'), textCol('account', 'Account'), moneyCol('amount', 'Amount'),
          textCol('method', 'Method'), textCol('reference', 'Reference'), textCol('status', 'Status'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['amount'], 'TOTAL'),
      };
    }
    case 'journal': {
      const rows = await query<Record<string, unknown>>(
        `SELECT e.entry_no AS "entryNo", e.entry_date::text AS "entryDate",
                e.memo, e.source_type AS "sourceType", e.status,
                a.code AS "accountCode", a.name AS "account",
                a.type AS "accountType", l.description,
                c.name AS contact, pr.name AS project, s.name AS site,
                l.debit::text, l.credit::text
           FROM journal_lines l
           JOIN journal_entries e ON e.id = l.entry_id
           JOIN accounts a ON a.id = l.account_id
           LEFT JOIN contacts c ON c.id = l.contact_id
           LEFT JOIN projects pr ON pr.id = l.project_id
           LEFT JOIN sites s ON s.id = l.site_id
          WHERE l.company_id = $1 AND e.status = 'posted'
            AND ($2::date IS NULL OR e.entry_date >= $2)
            AND ($3::date IS NULL OR e.entry_date <= $3)
            AND ($4::text IS NULL OR e.entry_no ILIKE '%' || $4 || '%' OR e.memo ILIKE '%' || $4 || '%')
          ORDER BY e.entry_date, e.entry_no, l.id`,
        [companyId, p.from ?? null, p.to ?? null, p.q ?? null],
      );
      return {
        sheetName: 'Journal', title: 'Journal',
        columns: [
          textCol('entryNo', 'Entry'), dateCol('entryDate', 'Date'), textCol('memo', 'Memo'),
          textCol('sourceType', 'Source'), textCol('status', 'Status'),
          textCol('accountCode', 'Code'), textCol('account', 'Account'), textCol('accountType', 'Type'),
          textCol('description', 'Description'), textCol('contact', 'Contact'),
          textCol('project', 'Project'), textCol('site', 'Site'),
          moneyCol('debit', 'Debit'), moneyCol('credit', 'Credit'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['debit', 'credit'], 'TOTAL'),
      };
    }
    case 'ledger-account':
    case 'ledger-contact': {
      if (!p.accountId && type === 'ledger-account') {
        throw new AppError('VALIDATION_ERROR', 'accountId is required for ledger-account exports.', {
          layer: 'route/validation',
        });
      }
      if (!p.contactId && type === 'ledger-contact') {
        throw new AppError('VALIDATION_ERROR', 'contactId is required for ledger-contact exports.', {
          layer: 'route/validation',
        });
      }
      const scopeCol = type === 'ledger-account' ? 'l.account_id' : 'l.contact_id';
      const scopeId = type === 'ledger-account' ? p.accountId! : p.contactId!;
      const title = type === 'ledger-account' ? 'Account ledger' : 'Contact ledger';
      const rows = await query<Record<string, unknown>>(
        `SELECT e.entry_no AS "entryNo", e.entry_date::text AS "entryDate",
                a.code AS "accountCode", a.name AS account,
                COALESCE(c.name, l.description) AS description,
                pr.name AS project, s.name AS site,
                l.debit::text, l.credit::text
           FROM journal_lines l
           JOIN journal_entries e ON e.id = l.entry_id
           JOIN accounts a ON a.id = l.account_id
           LEFT JOIN contacts c ON c.id = l.contact_id
           LEFT JOIN projects pr ON pr.id = l.project_id
           LEFT JOIN sites s ON s.id = l.site_id
          WHERE l.company_id = $1 AND ${scopeCol} = $2 AND e.status = 'posted'
            AND ($3::date IS NULL OR e.entry_date >= $3)
            AND ($4::date IS NULL OR e.entry_date <= $4)
          ORDER BY e.entry_date, e.entry_no`,
        [companyId, scopeId, p.from ?? null, p.to ?? null],
      );
      return {
        sheetName: title, title,
        columns: [
          textCol('entryNo', 'Entry'), dateCol('entryDate', 'Date'),
          textCol('accountCode', 'Code'), textCol('account', 'Account'),
          textCol('description', 'Description'), textCol('project', 'Project'), textCol('site', 'Site'),
          moneyCol('debit', 'Debit'), moneyCol('credit', 'Credit'),
        ],
        rows: rows.rows,
        totals: totalsRow(rows.rows, ['debit', 'credit'], 'TOTAL'),
      };
    }
    default:
      throw new AppError('VALIDATION_ERROR', `Unknown export type "${type}".`, {
        layer: 'route/validation',
      });
  }
}

function totalsRow(
  rows: Array<Record<string, unknown>>,
  keys: string[],
  label: string,
): TableData['totals'] {
  const values: Record<string, string> = {};
  for (const key of keys) {
    values[key] = round2(
      rows.reduce((acc, row) => acc.plus(d(row[key])), new Decimal(0)),
    );
  }
  return { label, values };
}

// ---------------- Report table builders ----------------

function sectionRows(
  data: Record<string, unknown>,
  keys: string[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const key of keys) {
    const section = data[key];
    if (Array.isArray(section)) {
      for (const row of section as Array<Record<string, unknown>>) {
        out.push({ section: key, ...row });
      }
    }
  }
  return out;
}

async function buildReportTable(
  companyId: string,
  type: string,
  params: Record<string, unknown>,
): Promise<TableData> {
  switch (type) {
    case 'profit-loss': {
      const data = (await profitLoss(companyId, params)).data;
      const rows = [
        ...sectionRows(data, ['income']),
        ...sectionRows(data, ['costOfSales']),
        ...sectionRows(data, ['expenses']),
      ];
      const summary = [
        { metric: 'Total income', amount: data.totalIncome },
        { metric: 'Total cost of sales', amount: data.totalCost },
        { metric: 'Gross profit', amount: data.grossProfit },
        { metric: 'Total expenses', amount: data.totalExpenses },
        { metric: 'Net profit', amount: data.netProfit },
      ];
      return {
        sheetName: 'Profit & Loss', title: 'Profit & Loss',
        columns: [textCol('section', 'Section'), textCol('code', 'Code'), textCol('name', 'Account'), moneyCol('amount', 'Amount')],
        rows: [...rows, ...summary.map((s) => ({ section: 'Total', code: '', name: s.metric, amount: s.amount }))],
      };
    }
    case 'balance-sheet': {
      const data = (await balanceSheet(companyId, params)).data;
      const rows = [
        ...sectionRows(data, ['assets']),
        ...sectionRows(data, ['liabilities']),
        ...sectionRows(data, ['equity']),
      ];
      return {
        sheetName: 'Balance Sheet', title: 'Balance Sheet',
        columns: [textCol('section', 'Section'), textCol('code', 'Code'), textCol('name', 'Account'), moneyCol('amount', 'Amount')],
        rows: [
          ...rows,
          { section: 'Totals', code: '', name: 'Total assets', amount: data.totalAssets },
          { section: 'Totals', code: '', name: 'Total liabilities', amount: data.totalLiabilities },
          { section: 'Totals', code: '', name: 'Total equity', amount: data.totalEquity },
          { section: 'Totals', code: '', name: 'Balanced', amount: data.isBalanced ? 'YES' : 'NO' },
        ],
      };
    }
    case 'trial-balance': {
      const data = (await trialBalance(
        companyId,
        params.asOf ?? params.as_of,
        params.projectId ?? params.project_id,
      )) as { accounts: Array<Record<string, unknown>>; totals: { debit: string; credit: string }; isBalanced: boolean };
      return {
        sheetName: 'Trial Balance', title: 'Trial Balance',
        columns: [textCol('code', 'Code'), textCol('name', 'Account'), textCol('type', 'Type'), moneyCol('debit', 'Debit'), moneyCol('credit', 'Credit')],
        rows: data.accounts,
        totals: { label: 'TOTAL', values: { debit: data.totals.debit, credit: data.totals.credit } },
      };
    }
    case 'vat': {
      const data = (await vatReport(companyId, params)).data as {
        months: Array<Record<string, unknown>>;
      };
      return {
        sheetName: 'VAT', title: 'VAT Summary',
        columns: [
          dateCol('month', 'Month'), moneyCol('outputVat', 'Output VAT'), moneyCol('outputNet', 'Output net'),
          moneyCol('inputVat', 'Input VAT'), moneyCol('inputNet', 'Input net'),
          moneyCol('payable', 'Payable'), moneyCol('refundable', 'Refundable'),
          { key: 'outputDocs', label: 'Output docs', type: 'number' },
          { key: 'inputDocs', label: 'Input docs', type: 'number' },
        ],
        rows: data.months,
      };
    }
    case 'ageing-receivables':
    case 'ageing-payables': {
      const cached = await (type === 'ageing-receivables'
        ? ageingReceivables(companyId, params)
        : ageingPayables(companyId, params));
      const data = cached.data as {
        parties: Array<Record<string, unknown>>;
        totals: Record<string, string>;
      };
      const rows = (data.parties ?? []).map((party) => ({
        contact: party.name,
        current: (party.totals as Record<string, string>)?.current,
        '1-30': (party.totals as Record<string, string>)?.days1to30,
        '31-60': (party.totals as Record<string, string>)?.days31to60,
        '61-90': (party.totals as Record<string, string>)?.days61to90,
        '90+': (party.totals as Record<string, string>)?.days90plus,
        total: party.total,
      }));
      return {
        sheetName: type === 'ageing-receivables' ? 'Ageing Receivables' : 'Ageing Payables',
        title: type === 'ageing-receivables' ? 'Ageing — Receivables' : 'Ageing — Payables',
        columns: [
          textCol('contact', 'Party'), moneyCol('current', 'Current'), moneyCol('1-30', '1-30'),
          moneyCol('31-60', '31-60'), moneyCol('61-90', '61-90'), moneyCol('90+', '90+'),
          moneyCol('total', 'Total'),
        ],
        rows,
        totals: data.totals
          ? {
              label: 'TOTAL',
              values: {
                current: data.totals.current ?? '0', '1-30': data.totals.days1to30 ?? '0',
                '31-60': data.totals.days31to60 ?? '0', '61-90': data.totals.days61to90 ?? '0',
                '90+': data.totals.days90plus ?? '0', total: data.totals.total ?? '0',
              },
            }
          : undefined,
      };
    }
    case 'payroll-register':
    case 'payroll-statutory': {
      const year = Number(params.year);
      const month = Number(params.month);
      if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
        throw new AppError('VALIDATION_ERROR', 'year and month are required.', {
          layer: 'route/validation',
        });
      }
      if (type === 'payroll-register') {
        const data = (await payrollRegister(companyId, year, month)) as {
          items: Array<Record<string, string>>;
          totals: Record<string, unknown>;
        };
        const sum = (key: string) =>
          round2(data.items.reduce((acc, row) => acc.plus(d(row[key])), new Decimal(0)));
        return {
          sheetName: 'Payroll Register', title: `Payroll Register ${year}-${String(month).padStart(2, '0')}`,
          columns: [
            textCol('employeeNo', 'No'), textCol('employeeName', 'Employee'), moneyCol('basic', 'Basic'),
            moneyCol('allowances', 'Allowances'), moneyCol('overtime', 'Overtime'), moneyCol('gross', 'Gross'),
            moneyCol('nssfEmployee', 'NSSF EE'), moneyCol('paye', 'PAYE'), moneyCol('otherDeductions', 'Other ded.'),
            moneyCol('advanceRecovery', 'Advance'), moneyCol('netPay', 'Net pay'),
          ],
          rows: data.items,
          totals: {
            label: 'TOTAL',
            values: {
              basic: sum('basic'),
              allowances: sum('allowances'),
              overtime: sum('overtime'),
              gross: sum('gross'),
              nssfEmployee: sum('nssfEmployee'),
              paye: sum('paye'),
              otherDeductions: sum('otherDeductions'),
              advanceRecovery: sum('advanceRecovery'),
              netPay: sum('netPay'),
            },
          },
        };
      }
      const data = (await statutoryReport(companyId, year, month)) as {
        byEmployee: Array<Record<string, unknown>>;
        totals: Record<string, unknown>;
      };
      const grossTotal = (data.byEmployee as Array<Record<string, string>>).reduce(
        (acc, row) => acc.plus(d(row.gross)),
        new Decimal(0),
      );
      return {
        sheetName: 'Statutory', title: `Statutory ${year}-${String(month).padStart(2, '0')}`,
        columns: [
          textCol('employeeNo', 'No'), textCol('employeeName', 'Employee'), moneyCol('gross', 'Gross'),
          moneyCol('paye', 'PAYE'), moneyCol('nssfEmployee', 'NSSF EE'), moneyCol('nssfEmployer', 'NSSF ER'),
          moneyCol('sdl', 'SDL'), moneyCol('wcf', 'WCF'),
        ],
        rows: data.byEmployee,
        totals: {
          label: 'TOTAL',
          values: {
            gross: round2(grossTotal),
            ...Object.fromEntries(Object.entries(data.totals ?? {}).map(([k, v]) => [k, String(v)])),
          },
        },
      };
    }
    default:
      throw new AppError('VALIDATION_ERROR', `Unknown export type "${type}".`, {
        layer: 'route/validation',
      });
  }
}

async function buildTable(
  companyId: string,
  type: string,
  params: Record<string, unknown>,
): Promise<TableData> {
  if (LIST_TYPES.has(type)) return buildListTable(companyId, type, parseListParams(params));
  if (REPORT_TYPES.has(type)) return buildReportTable(companyId, type, params);
  throw new AppError('VALIDATION_ERROR', `Unknown export type "${type}".`, {
    layer: 'route/validation',
  });
}

// ---------------- Export orchestration ----------------

export interface ExportRequestBody {
  type: string;
  format: string;
  params: Record<string, unknown>;
}

export function parseExportBody(body: Record<string, unknown>): ExportRequestBody {
  const type = String(body.type ?? '').trim();
  if (!EXPORT_TYPES.has(type)) {
    throw new AppError('VALIDATION_ERROR', `type must be one of: ${[...EXPORT_TYPES].join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const format = String(body.format ?? 'xlsx').trim();
  if (format !== 'xlsx' && format !== 'pdf') {
    throw new AppError('VALIDATION_ERROR', 'format must be xlsx or pdf.', {
      layer: 'route/validation',
    });
  }
  const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>;
  return { type, format, params };
}

// Generates the file for a queued export job and stores it; returns the storage key.
export async function processExportJob(
  companyId: string,
  payload: {
    exportType: string;
    format: string;
    params: Record<string, unknown>;
  },
): Promise<{ key: string; fileName: string; contentType: string }> {
  const company = await getCompany(companyId);
  const { buffer, fileName, contentType } = await renderExport(
    companyId,
    payload.exportType,
    payload.format,
    payload.params,
    company,
    null,
  );
  const ext = payload.format === 'pdf' ? 'pdf' : 'xlsx';
  const key = `exports/${companyId}/${randomUUID()}.${ext}`;
  await getStorage().put(key, buffer, contentType);
  return { key, fileName, contentType };
}

async function renderExport(
  companyId: string,
  type: string,
  format: string,
  params: Record<string, unknown>,
  company: CompanyView,
  generatedBy?: string | null,
): Promise<{ buffer: Buffer; fileName: string; contentType: string; rowCount: number }> {
  const table = await buildTable(companyId, type, params);
  const periodFrom = typeof params.from === 'string' ? params.from : undefined;
  const periodTo = typeof params.to === 'string' ? params.to : undefined;
  const base = exportFileName(company.name, table.title, format === 'pdf' ? 'pdf' : 'xlsx', periodFrom, periodTo);
  if (format === 'xlsx') {
    const buffer = await tableToXlsx(table);
    return { buffer, fileName: base, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', rowCount: table.rows.length };
  }
  const buffer = await renderReportPdf({
    ...table,
    company: companyProfile(company),
    period: periodLabel(params),
    generatedBy,
    generatedAt: new Date().toISOString(),
  });
  return { buffer, fileName: base, contentType: 'application/pdf', rowCount: table.rows.length };
}

function periodLabel(params: Record<string, unknown>): string | undefined {
  const parts = [params.from, params.to, params.asOf, params.as_of, params.year && params.month ? `${params.year}-${String(params.month).padStart(2, '0')}` : null]
    .filter(Boolean)
    .map(String);
  return parts.length ? parts.join(' → ') : undefined;
}

export async function requestExport(
  companyId: string,
  body: ExportRequestBody,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ jobId?: string; downloadUrl?: string; fileName?: string; status?: number }> {
  // Every PDF export and every export over the row threshold runs as a background job.
  if (body.format === 'pdf') {
    validateExportParams(body.type, body.params);
    const job = await withTx({ requestId: metadata.requestId, userId: metadata.actorUserId }, async (client) => {
      const inserted = await query<{ id: string }>(
        `INSERT INTO jobs (company_id, type, payload, created_by)
         VALUES ($1, 'export', $2, $3) RETURNING id`,
        [companyId, JSON.stringify({ exportType: body.type, format: body.format, params: body.params }), metadata.actorUserId],
        client,
      );
      return inserted.rows[0]!.id;
    });
    return { jobId: job, status: 202 };
  }

  // xlsx path: build table to count rows
  const company = await getCompany(companyId);
  const table = await buildTable(companyId, body.type, body.params);
  if (table.rows.length > JOB_ROW_THRESHOLD) {
    validateExportParams(body.type, body.params);
    const job = await withTx({ requestId: metadata.requestId, userId: metadata.actorUserId }, async (client) => {
      const inserted = await query<{ id: string }>(
        `INSERT INTO jobs (company_id, type, payload, created_by)
         VALUES ($1, 'export', $2, $3) RETURNING id`,
        [companyId, JSON.stringify({ exportType: body.type, format: body.format, params: body.params }), metadata.actorUserId],
        client,
      );
      return inserted.rows[0]!.id;
    });
    return { jobId: job, status: 202 };
  }
  const base = exportFileName(
    company.name,
    table.title,
    'xlsx',
    typeof body.params.from === 'string' ? body.params.from : undefined,
    typeof body.params.to === 'string' ? body.params.to : undefined,
  );
  const buffer = await tableToXlsx(table);
  const key = `exports/${companyId}/${randomUUID()}.xlsx`;
  await getStorage().put(key, buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const downloadUrl = await getStorage().presignGet(key, DOWNLOAD_TTL);
  return { downloadUrl, fileName: base, status: 200 };
}

function validateExportParams(type: string, params: Record<string, unknown>): void {
  for (const key of ['from', 'to', 'asOf', 'as_of'] as const) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') {
      parseDate(value, key);
    }
  }
  const has = (key: string) => {
    const value = params[key];
    return value !== undefined && value !== null && value !== '';
  };
  if (DATE_RANGE_TYPES.has(type) && (!has('from') || !has('to'))) {
    throw new AppError('VALIDATION_ERROR', 'from and to are required for this export.', {
      layer: 'route/validation',
    });
  }
  if (AS_OF_TYPES.has(type) && !has('asOf') && !has('as_of')) {
    throw new AppError('VALIDATION_ERROR', 'asOf is required for this export.', {
      layer: 'route/validation',
    });
  }
  if ((type === 'ledger-account') && !(params.accountId ?? params.account_id)) {
    throw new AppError('VALIDATION_ERROR', 'accountId is required.', { layer: 'route/validation' });
  }
  if ((type === 'ledger-contact') && !(params.contactId ?? params.contact_id)) {
    throw new AppError('VALIDATION_ERROR', 'contactId is required.', { layer: 'route/validation' });
  }
  if ((type === 'payroll-register' || type === 'payroll-statutory')) {
    const year = Number(params.year);
    const month = Number(params.month);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new AppError('VALIDATION_ERROR', 'year and month are required.', { layer: 'route/validation' });
    }
  }
}

// ---------------- Job status ----------------

export async function getExportJob(
  companyId: string,
  jobId: string,
): Promise<{ status: string; downloadUrl?: string | undefined; fileName?: string | undefined; error?: string | null | undefined }> {
  requireUuid(jobId, 'jobId');
  const result = await query<{ status: string; resultKey: string | null; error: string | null; payload: Record<string, unknown> }>(
    `SELECT status, result_key AS "resultKey", error, payload FROM jobs
      WHERE id = $1 AND company_id = $2 AND type = 'export'`,
    [jobId, companyId],
  );
  const job = result.rows[0];
  if (!job) {
    throw new AppError('NOT_FOUND', 'The export job was not found.', { layer: 'repository/SQL' });
  }
  let downloadUrl: string | undefined;
  if (job.status === 'done' && job.resultKey) {
    downloadUrl = await getStorage().presignGet(job.resultKey, DOWNLOAD_TTL);
  }
  return {
    status: job.status,
    downloadUrl,
    fileName: job.resultKey ? job.resultKey.split('/').pop() : undefined,
    error: job.error,
  };
}

// ---------------- Document PDFs ----------------

async function companyBankDetails(companyId: string): Promise<string[]> {
  const result = await query<{ bankName: string; accountName: string; accountNumber: string | null; currency: string }>(
    `SELECT ba.bank_name AS "bankName", ba.account_name AS "accountName",
            ba.account_number AS "accountNumber", ba.currency
       FROM bank_accounts ba WHERE ba.company_id = $1 AND ba.is_active = true
       ORDER BY ba.created_at LIMIT 1`,
    [companyId],
  );
  const row = result.rows[0];
  if (!row) return [];
  return [
    `${row.bankName} — ${row.accountName}${row.accountNumber ? ` (${row.accountNumber})` : ''}`,
  ];
}

async function partyMeta(contactId: string | null | undefined): Promise<{ name: string; meta: string[]; tin: string | null }> {
  if (!contactId) return { name: '—', meta: [], tin: null };
  const result = await query<{ name: string; tin: string | null; phone: string | null; email: string | null }>(
    `SELECT name, tin, phone, email FROM contacts WHERE id = $1`,
    [contactId],
  );
  const row = result.rows[0];
  if (!row) return { name: '—', meta: [], tin: null };
  return {
    name: row.name,
    tin: row.tin,
    meta: [row.tin ? `TIN: ${row.tin}` : null, [row.phone, row.email].filter(Boolean).join(' | ') || null]
      .filter(Boolean) as string[],
  };
}

function projectSiteLabel(
  projectId: string | null | undefined,
  siteId: string | null | undefined,
  projectName?: string | null | undefined,
  siteName?: string | null | undefined,
): string | undefined {
  const parts: string[] = [];
  if (projectName ?? projectId) parts.push(`Project: ${projectName ?? projectId}`);
  if (siteName ?? siteId) parts.push(`Site: ${siteName ?? siteId}`);
  return parts.length ? parts.join('   ') : undefined;
}

const ITEM_COLUMNS = ['Description', 'Qty', 'Unit', 'Unit price', 'VAT %', 'Amount'];
const itemCells = (line: DocLine) => [
  line.description,
  String(line.quantity ?? ''),
  line.unit ?? '',
  line.unitPrice !== undefined ? money(line.unitPrice) : '',
  line.taxRate !== undefined ? String(line.taxRate) : '',
  line.amount !== undefined ? money(line.amount) : '',
];

export async function renderDocumentPdfFor(
  companyId: string,
  kind: 'invoice' | 'quotation' | 'bill' | 'voucher' | 'expense' | 'payslip',
  id: string,
  employeeId?: string,
): Promise<Buffer> {
  const company = await getCompany(companyId);
  const meta = {
    company: companyProfile(company),
    title: kind === 'payslip' ? 'Payslip' : kind[0]!.toUpperCase() + kind.slice(1),
    generatedAt: new Date().toISOString(),
  };
  const bankDetails = await companyBankDetails(companyId);

  if (kind === 'invoice') {
    const inv = await getInvoice(companyId, id);
    const party = await partyMeta(inv.contactId);
    const project = inv.projectId
      ? await query<{ name: string }>(`SELECT name FROM projects WHERE id = $1`, [inv.projectId])
      : { rows: [] as Array<{ name: string }> };
    const site = inv.siteId
      ? await query<{ name: string }>(`SELECT name FROM sites WHERE id = $1`, [inv.siteId])
      : { rows: [] as Array<{ name: string }> };
    const rates = [...new Set((inv.items ?? []).map((i) => i.taxRate).filter(Boolean))];
    const vatLabel = rates.length === 1 && rates[0] ? `${rates[0]}% VAT` : 'VAT';
    const spec: InvoicePdfSpec = {
      number: inv.number,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      currency: inv.currency,
      clientName: party.name,
      clientTin: party.tin,
      clientMeta: party.meta,
      projectSite: projectSiteLabel(inv.projectId, inv.siteId, project.rows[0]?.name, site.rows[0]?.name),
      vatLabel,
      lines: (inv.items ?? []).map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.unitPrice,
        amount: item.lineSubtotal,
        vat: item.lineTax,
        total: item.lineTotal,
      })),
      totals: [
        { label: 'SUB-TOTAL', value: money(inv.subtotal, inv.currency) },
        { label: vatLabel, value: money(inv.taxTotal, inv.currency) },
        { label: 'TOTAL', value: money(inv.total, inv.currency), bold: true },
        { label: 'Amount paid', value: money(inv.amountPaid, inv.currency) },
        { label: 'Balance', value: money(inv.balance, inv.currency) },
      ],
      notes: inv.notes,
      terms: inv.terms,
    };
    return renderInvoicePdf(meta, spec);
  }

  if (kind === 'quotation') {
    const q = await getQuotation(companyId, id);
    const party = await partyMeta(q.contactId);
    const spec: DocSpec = {
      kind: 'quotation',
      number: q.number,
      dateLabel: 'Date', dateValue: q.issueDate,
      secondLabel: 'Valid until', secondValue: q.validUntil ?? '—',
      partyLabel: 'Prepared for', partyName: party.name, partyMeta: party.meta,
      projectSite: projectSiteLabel(q.projectId, q.siteId),
      lines: (q.items ?? []).map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.unitPrice,
        taxRate: item.taxRate,
        amount: item.lineTotal,
      })),
      columns: ITEM_COLUMNS,
      lineCells: itemCells,
      totals: [
        { label: 'Subtotal', value: money(q.subtotal, q.currency) },
        { label: 'VAT', value: money(q.taxTotal, q.currency) },
        { label: 'Total', value: money(q.total, q.currency) },
      ],
      notes: q.notes,
      terms: q.terms,
      bankDetails,
    };
    return renderDocumentPdf(meta, spec);
  }

  if (kind === 'bill') {
    const b = await getBill(companyId, id);
    const party = await partyMeta(b.contactId);
    const spec: DocSpec = {
      kind: 'bill',
      number: b.number,
      dateLabel: 'Bill date', dateValue: b.billDate,
      secondLabel: 'Due date', secondValue: b.dueDate,
      partyLabel: 'Supplier', partyName: party.name, partyMeta: party.meta,
      projectSite: projectSiteLabel(b.projectId, b.siteId),
      lines: (b.items ?? []).map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.unitPrice,
        taxRate: item.taxRate,
        amount: item.lineTotal,
      })),
      columns: ITEM_COLUMNS,
      lineCells: itemCells,
      totals: [
        { label: 'Subtotal', value: money(b.subtotal, b.currency) },
        { label: 'VAT', value: money(b.taxTotal, b.currency) },
        { label: 'Total', value: money(b.total, b.currency) },
        { label: 'Amount paid', value: money(b.amountPaid, b.currency) },
        { label: 'Balance', value: money(b.balance, b.currency) },
      ],
      notes: b.notes,
      bankDetails,
    };
    return renderDocumentPdf(meta, spec);
  }

  if (kind === 'voucher') {
    const v = await getVoucher(companyId, id);
    let debitAccount: string | null = null;
    if (v.expenseId) {
      const acc = await query<{ name: string }>(
        `SELECT a.name FROM expenses e JOIN accounts a ON a.id = e.expense_account_id WHERE e.id = $1`,
        [v.expenseId],
      );
      debitAccount = acc.rows[0]?.name ?? null;
    }
    const spec: VoucherPdfSpec = {
      number: v.voucherNo,
      date: v.voucherDate,
      payeeName: v.payeeName,
      purpose: v.purpose,
      amount: v.amount,
      currency: company.baseCurrency,
      debitAccount,
      projectSite: projectSiteLabel(v.projectId, v.siteId, v.projectName, v.siteName),
      approvedBy: v.approvedBy ?? null,
    };
    return renderVoucherPdf(meta, spec);
  }

  if (kind === 'expense') {
    const e = await getExpense(companyId, id);
    const spec: DocSpec = {
      kind: 'expense',
      number: e.number,
      dateLabel: 'Date', dateValue: e.expenseDate,
      partyLabel: 'Payee', partyName: e.payeeName ?? e.payeeContactName ?? '—',
      projectSite: projectSiteLabel(e.projectId, e.siteId),
      lines: [{ description: e.description ?? e.expenseAccountName ?? 'Expense', amount: e.total }],
      columns: ['Description', 'Amount'],
      lineCells: (line) => [line.description, money(line.amount)],
      totals: [
        { label: 'Net', value: money(e.amount) },
        { label: 'VAT', value: money(e.taxAmount) },
        { label: 'Total', value: money(e.total) },
      ],
      notes: e.reference ? `Reference: ${e.reference}` : null,
      bankDetails,
    };
    return renderDocumentPdf(meta, spec);
  }

  // payslip — employer contributions (NSSF ER, SDL, WCF) intentionally omitted
  requireUuid(employeeId ?? '', 'employeeId');
  const payslip = (await getPayslip(companyId, id, employeeId!)) as {
    run: { number: string; periodYear: number; periodMonth: number; payDate: string };
    employee: { jobTitle?: string | null; fullName?: string } | undefined;
    item: PayrollItemView;
  };
  const item = payslip.item;
  const spec: DocSpec = {
    kind: 'payslip',
    number: `Payslip — ${payslip.run.number}`,
    dateLabel: 'Pay date', dateValue: payslip.run.payDate,
    secondLabel: 'Period', secondValue: `${payslip.run.periodYear}-${String(payslip.run.periodMonth).padStart(2, '0')}`,
    partyLabel: 'Employee', partyName: String(item.employeeName ?? ''),
    partyMeta: [
      item.employeeNo ? `No: ${item.employeeNo}` : null,
      payslip.employee?.jobTitle ? `Title: ${payslip.employee.jobTitle}` : null,
    ].filter(Boolean) as string[],
    projectSite: projectSiteLabel(item.projectId, item.siteId, item.projectName, item.siteName),
    lines: [
      { description: 'Basic salary', amount: item.basic },
      { description: 'Allowances', amount: item.allowances },
      { description: 'Overtime', amount: item.overtime },
      { description: 'Gross pay', amount: item.gross },
      { description: 'NSSF (employee)', amount: `-${item.nssfEmployee}` },
      { description: 'PAYE', amount: `-${item.paye}` },
      { description: 'Other deductions', amount: `-${item.otherDeductions}` },
      { description: 'Advance recovery', amount: `-${item.advanceRecovery}` },
    ],
    columns: ['Description', 'Amount'],
    lineCells: (line) => [
      line.description,
      String(line.amount).startsWith('-') ? `-${money(String(line.amount).slice(1))}` : money(line.amount),
    ],
    totals: [{ label: 'Net pay', value: money(item.netPay) }],
    notes: item.notes ?? null,
    signatureLabel: 'Employee signature',
  };
  return renderDocumentPdf(meta, spec);
}
