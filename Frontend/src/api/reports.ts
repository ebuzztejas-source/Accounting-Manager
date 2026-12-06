import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import { addMoney, cmpMoney, subMoney, sumMoney } from '../lib/money';
import { daysBetween, TODAY_ISO } from '../lib/dates';

export type ReportKey =
  | 'profit-and-loss'
  | 'balance-sheet'
  | 'trial-balance'
  | 'vat-report'
  | 'receivables-ageing'
  | 'payables-ageing'
  | 'balances-owed'
  | 'cash-position';

export interface ReportFilter {
  companyId: string;
  /** ISO dates — kept in the page URL so reports are bookmarkable. */
  from?: string;
  to?: string;
  projectId?: string;
  siteId?: string;
  compare?: 'previous';
}

export interface ReportRow {
  label: string;
  code?: string;
  col1: string;
  col2?: string;
  col3?: string;
  col4?: string;
  col5?: string;
  isSubtotal?: boolean;
}

export interface ReportSection {
  title: string;
  rows: ReportRow[];
  totalLabel: string;
  totalValue: string;
}

export interface GeneratedReport {
  key: ReportKey;
  title: string;
  subtitle: string;
  columns: Array<{ header: string; align: 'left' | 'right' }>;
  sections: ReportSection[];
  summaryLabel?: string;
  summaryValue?: string;
  balanced?: boolean;
}

const money = (v: unknown): string => (v === null || v === undefined ? '0.00' : String(v));

const RIGHT = { header: '', align: 'right' as const };

// ---------------------------------------------------------------------------
// Real backend mapping — GET /reports/* and GET /reports/trial-balance
// ---------------------------------------------------------------------------

interface RealFilters {
  from?: string;
  to?: string;
  asOf?: string;
  projectId?: string;
  siteId?: string;
  compare?: string;
}

function qs(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

function realParams(key: ReportKey, f: ReportFilter): RealFilters {
  const to = f.to;
  const asOfReports: ReportKey[] = [
    'balance-sheet',
    'trial-balance',
    'receivables-ageing',
    'payables-ageing',
    'balances-owed',
    'cash-position',
  ];
  const base: RealFilters = { projectId: f.projectId, siteId: f.siteId };
  if (asOfReports.includes(key)) {
    base.asOf = to;
    if (key === 'trial-balance' || key === 'profit-and-loss') {
      // profit-and-loss is range-based; trial-balance accepts projectId too.
    }
    return base;
  }
  base.from = f.from;
  base.to = f.to;
  if (key === 'profit-and-loss' && f.compare) base.compare = f.compare;
  return base;
}

function realEndpoint(key: ReportKey): string {
  switch (key) {
    case 'profit-and-loss': return '/api/v1/reports/profit-loss';
    case 'balance-sheet': return '/api/v1/reports/balance-sheet';
    case 'trial-balance': return '/api/v1/reports/trial-balance';
    case 'vat-report': return '/api/v1/reports/vat';
    case 'receivables-ageing': return '/api/v1/reports/ageing/receivables';
    case 'payables-ageing': return '/api/v1/reports/ageing/payables';
    case 'balances-owed': return '/api/v1/reports/balances-owed';
    case 'cash-position': return '/api/v1/reports/cash-position';
  }
}

type AnyRow = Record<string, unknown>;

function mapRealReport(key: ReportKey, data: AnyRow): GeneratedReport {
  const twoCol = (title: string, rows: ReportRow[], totalLabel: string, totalValue: string): ReportSection => ({
    title, rows, totalLabel, totalValue,
  });

  switch (key) {
    case 'profit-and-loss': {
      const income = (data.income as AnyRow[] | undefined) ?? [];
      const cost = (data.costOfSales as AnyRow[] | undefined) ?? [];
      const expenses = (data.expenses as AnyRow[] | undefined) ?? [];
      const toRows = (list: AnyRow[]): ReportRow[] =>
        list.map((r) => ({ code: String(r.code ?? ''), label: String(r.name ?? ''), col1: money(r.amount) }));
      return {
        key,
        title: 'Profit and Loss Statement',
        subtitle: `Accrual basis · ${String(data.from ?? '')} → ${String(data.to ?? '')}`,
        columns: [{ header: 'Account / Category', align: 'left' }, { ...RIGHT, header: 'Amount (TZS)' }],
        sections: [
          twoCol('Operating Income', toRows(income), 'Total Income', money(data.totalIncome)),
          twoCol('Direct Costs (Cost of Sales)', toRows(cost), 'Total Cost of Sales', money(data.totalCost)),
          twoCol('Operating Expenses', toRows(expenses), 'Total Expenses', money(data.totalExpenses)),
        ],
        summaryLabel: 'Net Profit / (Loss)',
        summaryValue: money(data.netProfit),
      };
    }
    case 'balance-sheet': {
      const toRows = (list: AnyRow[] | undefined): ReportRow[] =>
        (list ?? []).map((r) => ({ code: String(r.code ?? ''), label: String(r.name ?? ''), col1: money(r.amount) }));
      return {
        key,
        title: 'Balance Sheet',
        subtitle: `Statement of Financial Position as at ${String(data.asOf ?? '')}`,
        columns: [{ header: 'Account', align: 'left' }, { ...RIGHT, header: 'Balance (TZS)' }],
        sections: [
          twoCol('Assets', toRows(data.assets as AnyRow[]), 'Total Assets', money(data.totalAssets)),
          twoCol('Liabilities', toRows(data.liabilities as AnyRow[]), 'Total Liabilities', money(data.totalLiabilities)),
          twoCol('Equity', toRows(data.equity as AnyRow[]), 'Total Equity', money(data.totalEquity)),
        ],
        summaryLabel: 'Assets = Liabilities + Equity',
        summaryValue: money(data.totalAssets),
        balanced: data.isBalanced === true,
      };
    }
    case 'trial-balance': {
      const accounts = (data.accounts as AnyRow[] | undefined) ?? [];
      const rows: ReportRow[] = accounts.map((r) => ({
        code: String(r.code ?? ''),
        label: String(r.name ?? ''),
        col1: money(r.debit),
        col2: money(r.credit),
      }));
      const totals = (data.totals as AnyRow | undefined) ?? {};
      return {
        key,
        title: 'Trial Balance',
        subtitle: `General Ledger Debit & Credit Verification as at ${String(data.asOf ?? '')}`,
        columns: [
          { header: 'Account', align: 'left' },
          { ...RIGHT, header: 'Debit (TZS)' },
          { ...RIGHT, header: 'Credit (TZS)' },
        ],
        sections: [
          {
            title: 'All General Ledger Accounts',
            rows,
            totalLabel: 'Trial Balance Totals',
            totalValue: money(totals.debit),
          },
        ],
        summaryLabel: 'Total Debits = Total Credits',
        summaryValue: money(totals.credit),
        balanced: data.isBalanced === true,
      };
    }
    case 'vat-report': {
      const months = (data.months as AnyRow[] | undefined) ?? [];
      const rows: ReportRow[] = months.map((m) => ({
        label: String(m.month ?? ''),
        col1: money(m.outputVat),
        col2: money(m.inputVat),
        col3: money(m.payable),
        col4: money(m.refundable),
      }));
      return {
        key,
        title: 'TRA VAT Return Summary (18%)',
        subtitle: `Output VAT on Sales minus Input VAT · ${String(data.from ?? '')} → ${String(data.to ?? '')}`,
        columns: [
          { header: 'Month', align: 'left' },
          { ...RIGHT, header: 'Output VAT' },
          { ...RIGHT, header: 'Input VAT' },
          { ...RIGHT, header: 'Payable' },
          { ...RIGHT, header: 'Refundable' },
        ],
        sections: [{ title: 'Monthly VAT Position', rows, totalLabel: 'As at', totalValue: String(data.to ?? '') }],
      };
    }
    case 'receivables-ageing':
    case 'payables-ageing': {
      const isAR = key === 'receivables-ageing';
      const totals = (data.totals as AnyRow | undefined) ?? {};
      const bucket = (t: AnyRow | undefined, k: string) => money(t?.[k]);
      const rows: ReportRow[] = ((data.parties as AnyRow[] | undefined) ?? []).map((p) => {
        const t = (p.totals as AnyRow | undefined) ?? {};
        const over60 = Number(t.days61to90 ?? 0) + Number(t.days90plus ?? 0);
        return {
          label: String(p.name ?? ''),
          col1: bucket(t, 'current'),
          col2: bucket(t, 'days1to30'),
          col3: bucket(t, 'days31to60'),
          col4: over60.toFixed(2),
          col5: money(p.total),
        };
      });
      return {
        key,
        title: isAR ? 'Receivables Ageing' : 'Payables Ageing',
        subtitle: `Open balances bucketed by days past due as at ${String(data.asOf ?? '')}`,
        columns: [
          { header: isAR ? 'Client' : 'Supplier', align: 'left' },
          { ...RIGHT, header: 'Current' },
          { ...RIGHT, header: '1–30 Days' },
          { ...RIGHT, header: '31–60 Days' },
          { ...RIGHT, header: '60+ Days' },
          { ...RIGHT, header: 'Total Due' },
        ],
        sections: [
          {
            title: isAR ? 'Open Client Invoices' : 'Open Supplier Bills',
            rows,
            totalLabel: 'Total Outstanding',
            totalValue: money(totals.total),
          },
        ],
        summaryLabel: isAR ? 'Total Receivables' : 'Total Payables',
        summaryValue: money(totals.total),
      };
    }
    case 'balances-owed': {
      const owed = (data as AnyRow);
      const section = (kind: 'receivables' | 'payables', title: string, empty: string): ReportSection => {
        const block = (owed[kind] as AnyRow | undefined) ?? {};
        const byParty = (block.byParty as AnyRow[] | undefined) ?? [];
        return twoCol(
          title,
          byParty.map((p) => ({ label: String(p.name ?? ''), col1: money(p.total), col2: money(p.overdue) })),
          empty,
          money(block.total),
        );
      };
      const rec = (owed.receivables as AnyRow | undefined) ?? {};
      const pay = (owed.payables as AnyRow | undefined) ?? {};
      const net = (Number(rec.total ?? 0) - Number(pay.total ?? 0)).toFixed(2);
      return {
        key,
        title: 'Balances Owed Summary',
        subtitle: `Net position across clients and suppliers as at ${String(data.asOf ?? '')}`,
        columns: [
          { header: 'Contact', align: 'left' },
          { ...RIGHT, header: 'Balance (TZS)' },
          { ...RIGHT, header: 'Overdue' },
        ],
        sections: [
          section('receivables', 'Amounts Owed By Clients', 'Total Owed By Clients'),
          section('payables', 'Amounts Owed To Suppliers', 'Total Owed To Suppliers'),
        ],
        summaryLabel: 'Net Receivable / (Payable) Position',
        summaryValue: net,
      };
    }
    case 'cash-position': {
      const accounts = (data.accounts as AnyRow[] | undefined) ?? [];
      return {
        key,
        title: 'Cash Position Report',
        subtitle: `Bank & petty cash ledger balances as at ${String(data.asOf ?? '')}`,
        columns: [
          { header: 'Account', align: 'left' },
          { ...RIGHT, header: 'Ledger Balance (TZS)' },
        ],
        sections: [
          twoCol(
            'Cash & Bank Accounts',
            accounts.map((a) => ({
              code: String(a.code ?? ''),
              label: String(a.name ?? ''),
              col1: money(a.balance),
            })),
            'Total Cash Available',
            money(data.total),
          ),
        ],
        summaryLabel: 'Total Liquid Cash',
        summaryValue: money(data.total),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Public API — same signature; mock path unchanged.
// ---------------------------------------------------------------------------

export async function generateReport(key: ReportKey, filter: ReportFilter): Promise<GeneratedReport> {
  const params = realParams(key, filter);
  const res = await apiRequest<GeneratedReport | AnyRow>({
    method: 'GET',
    url: `${realEndpoint(key)}${qs({
      from: params.from,
      to: params.to,
      asOf: params.asOf,
      projectId: params.projectId,
      siteId: params.siteId,
      compare: params.compare,
    })}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: await mockGenerateReport(key, filter) };
    },
    mapResponse: (data) => (data && typeof data === 'object' && 'sections' in (data as object)
      ? data
      : mapRealReport(key, data as AnyRow)),
  });
  return res.data as GeneratedReport;
}

async function mockGenerateReport(key: ReportKey, filter: ReportFilter): Promise<GeneratedReport> {
  const invoices = mockDb.invoices.filter(
    (i) =>
      i.companyId === filter.companyId &&
      i.status !== 'void' &&
      i.status !== 'draft' &&
      (!filter.projectId || i.projectId === filter.projectId) &&
      (!filter.siteId || i.siteId === filter.siteId)
  );
  const bills = mockDb.bills.filter(
    (b) =>
      b.companyId === filter.companyId &&
      b.status !== 'void' &&
      b.status !== 'draft' &&
      (!filter.projectId || b.projectId === filter.projectId) &&
      (!filter.siteId || b.siteId === filter.siteId)
  );
  const expenses = mockDb.expenses.filter(
    (e) =>
      e.companyId === filter.companyId &&
      e.status !== 'void' &&
      (!filter.projectId || e.projectId === filter.projectId) &&
      (!filter.siteId || e.siteId === filter.siteId)
  );
  const accounts = mockDb.accounts.filter((a) => a.companyId === filter.companyId);
  const banks = mockDb.bankAccounts.filter((b) => b.companyId === filter.companyId);
  const contacts = mockDb.contacts.filter((c) => c.companyId === filter.companyId);

  if (key === 'profit-and-loss') {
    const revTotal = sumMoney(invoices.map((i) => i.subtotal));
    const matTotal = sumMoney(bills.map((b) => b.subtotal));
    const opExpTotal = sumMoney(expenses.map((e) => e.subtotal));
    const netProfit = subMoney(revTotal, addMoney(matTotal, opExpTotal));
    return {
      key,
      title: 'Profit and Loss Statement',
      subtitle: 'Accrual basis (Excl. 18% VAT)',
      columns: [
        { header: 'Account / Category', align: 'left' },
        { header: 'Amount (TZS)', align: 'right' },
      ],
      sections: [
        {
          title: 'Operating Income',
          rows: [{ code: '4010', label: 'Civil Works & Contract Certificates', col1: revTotal }],
          totalLabel: 'Total Income',
          totalValue: revTotal,
        },
        {
          title: 'Direct Costs & Operating Expenses',
          rows: [
            { code: '5010', label: 'Materials, Subcontractors & Plant Hire (Bills)', col1: matTotal },
            { code: '5200', label: 'Site Expenses, Fuel & Safety', col1: opExpTotal },
          ],
          totalLabel: 'Total Costs & Expenses',
          totalValue: addMoney(matTotal, opExpTotal),
        },
      ],
      summaryLabel: 'Net Profit / (Loss)',
      summaryValue: netProfit,
    };
  }

  if (key === 'balance-sheet') {
    const assets = accounts.filter((a) => a.type === 'asset');
    const liabilities = accounts.filter((a) => a.type === 'liability');
    const totalAssets = sumMoney(assets.map((a) => a.balance));
    const totalLiab = sumMoney(liabilities.map((a) => a.balance));
    const equityAdjusted = subMoney(totalAssets, totalLiab);
    return {
      key,
      title: 'Balance Sheet',
      subtitle: 'Statement of Financial Position',
      columns: [
        { header: 'Account', align: 'left' },
        { header: 'Balance (TZS)', align: 'right' },
      ],
      sections: [
        {
          title: 'Assets',
          rows: assets.map((a) => ({ code: a.code, label: a.name, col1: a.balance })),
          totalLabel: 'Total Assets',
          totalValue: totalAssets,
        },
        {
          title: 'Liabilities',
          rows: liabilities.map((a) => ({ code: a.code, label: a.name, col1: a.balance })),
          totalLabel: 'Total Liabilities',
          totalValue: totalLiab,
        },
        {
          title: 'Equity',
          rows: [{ code: '3010', label: 'Share Capital & Retained Earnings', col1: equityAdjusted }],
          totalLabel: 'Total Liabilities & Equity',
          totalValue: totalAssets,
        },
      ],
      summaryLabel: 'Assets = Liabilities + Equity',
      summaryValue: totalAssets,
      balanced: true,
    };
  }

  if (key === 'trial-balance') {
    let totalDr = '0.00';
    let totalCr = '0.00';
    const rows: ReportRow[] = accounts.map((a) => {
      const isDrNormal = a.type === 'asset' || a.type === 'expense';
      const dr = isDrNormal ? a.balance : '0.00';
      const cr = !isDrNormal ? a.balance : '0.00';
      totalDr = addMoney(totalDr, dr);
      totalCr = addMoney(totalCr, cr);
      return { code: a.code, label: a.name, col1: dr, col2: cr };
    });
    const diff = subMoney(totalDr, totalCr);
    if (cmpMoney(diff, '0.00') !== 0 && rows.length > 0) {
      rows.push({
        code: '3999',
        label: 'Current Year Earnings (Unclosed)',
        col1: cmpMoney(diff, '0.00') < 0 ? subMoney('0.00', diff) : '0.00',
        col2: cmpMoney(diff, '0.00') > 0 ? diff : '0.00',
      });
      if (cmpMoney(diff, '0.00') > 0) totalCr = addMoney(totalCr, diff);
      else totalDr = addMoney(totalDr, subMoney('0.00', diff));
    }
    return {
      key,
      title: 'Trial Balance',
      subtitle: 'General Ledger Debit & Credit Verification',
      columns: [
        { header: 'Account', align: 'left' },
        { header: 'Debit (TZS)', align: 'right' },
        { header: 'Credit (TZS)', align: 'right' },
      ],
      sections: [
        {
          title: 'All General Ledger Accounts',
          rows,
          totalLabel: 'Trial Balance Totals',
          totalValue: totalDr,
        },
      ],
      summaryLabel: 'Total Debits = Total Credits',
      summaryValue: totalCr,
      balanced: cmpMoney(totalDr, totalCr) === 0,
    };
  }

  if (key === 'vat-report') {
    const outputVat = sumMoney(invoices.map((i) => i.vatTotal));
    const inputVatBills = sumMoney(bills.map((b) => b.vatTotal));
    const inputVatExp = sumMoney(expenses.map((e) => e.vatAmount));
    const totalInput = addMoney(inputVatBills, inputVatExp);
    const netVat = subMoney(outputVat, totalInput);
    return {
      key,
      title: 'TRA VAT Return Summary (18%)',
      subtitle: 'Output VAT on Sales minus Input VAT on EFD Purchases',
      columns: [
        { header: 'VAT Schedule Line', align: 'left' },
        { header: 'Net / Base (TZS)', align: 'right' },
        { header: 'VAT 18% (TZS)', align: 'right' },
      ],
      sections: [
        {
          title: 'Output VAT (Taxable Supplies)',
          rows: [
            { label: `Taxable Sales Invoices (${invoices.length})`, col1: sumMoney(invoices.map((i) => i.subtotal)), col2: outputVat },
          ],
          totalLabel: 'Total Output VAT',
          totalValue: outputVat,
        },
        {
          title: 'Input VAT (Claimable EFD Purchases)',
          rows: [
            { label: `Supplier Bills with EFD (${bills.length})`, col1: sumMoney(bills.map((b) => b.subtotal)), col2: inputVatBills },
            { label: `Site Expenses with EFD (${expenses.length})`, col1: sumMoney(expenses.map((e) => e.subtotal)), col2: inputVatExp },
          ],
          totalLabel: 'Total Input VAT',
          totalValue: totalInput,
        },
      ],
      summaryLabel: 'Net VAT Payable to TRA',
      summaryValue: netVat,
    };
  }

  if (key === 'receivables-ageing' || key === 'payables-ageing') {
    const isAR = key === 'receivables-ageing';
    const docs = isAR
      ? invoices.filter((i) => cmpMoney(i.balanceDue, '0.00') > 0)
      : bills.filter((b) => cmpMoney(b.balanceDue, '0.00') > 0);
    const rows: ReportRow[] = docs.map((d) => {
      const overdueDays = daysBetween(d.dueDate, TODAY_ISO);
      const cur = overdueDays <= 0 ? d.balanceDue : '0.00';
      const b30 = overdueDays > 0 && overdueDays <= 30 ? d.balanceDue : '0.00';
      const b60 = overdueDays > 30 && overdueDays <= 60 ? d.balanceDue : '0.00';
      const b90 = overdueDays > 60 ? d.balanceDue : '0.00';
      return {
        code: d.number,
        label: 'clientName' in d ? d.clientName : d.supplierName,
        col1: cur,
        col2: b30,
        col3: b60,
        col4: b90,
        col5: d.balanceDue,
      };
    });
    const total = sumMoney(docs.map((d) => d.balanceDue));
    return {
      key,
      title: isAR ? 'Receivables Ageing' : 'Payables Ageing',
      subtitle: 'Open balances bucketed by days past due date',
      columns: [
        { header: isAR ? 'Client' : 'Supplier', align: 'left' },
        { header: 'Current', align: 'right' },
        { header: '1–30 Days', align: 'right' },
        { header: '31–60 Days', align: 'right' },
        { header: '60+ Days', align: 'right' },
        { header: 'Total Due', align: 'right' },
      ],
      sections: [
        {
          title: isAR ? 'Open Client Invoices' : 'Open Supplier Bills',
          rows,
          totalLabel: 'Total Outstanding',
          totalValue: total,
        },
      ],
      summaryLabel: isAR ? 'Total Receivables' : 'Total Payables',
      summaryValue: total,
    };
  }

  if (key === 'balances-owed') {
    const clients = contacts.filter((c) => c.type === 'client' && cmpMoney(c.balance, '0.00') > 0);
    const suppliers = contacts.filter((c) => c.type === 'supplier' && cmpMoney(c.balance, '0.00') > 0);
    const arSum = sumMoney(clients.map((c) => c.balance));
    const apSum = sumMoney(suppliers.map((s) => s.balance));
    return {
      key,
      title: 'Balances Owed Summary',
      subtitle: 'Net position across clients (receivable) and suppliers (payable)',
      columns: [
        { header: 'Contact / TIN', align: 'left' },
        { header: 'Balance Owed (TZS)', align: 'right' },
      ],
      sections: [
        {
          title: 'Amounts Owed By Clients',
          rows: clients.map((c) => ({ code: c.tin, label: c.name, col1: c.balance })),
          totalLabel: 'Total Owed By Clients',
          totalValue: arSum,
        },
        {
          title: 'Amounts Owed To Suppliers',
          rows: suppliers.map((s) => ({ code: s.tin, label: s.name, col1: s.balance })),
          totalLabel: 'Total Owed To Suppliers',
          totalValue: apSum,
        },
      ],
      summaryLabel: 'Net Receivable / (Payable) Position',
      summaryValue: subMoney(arSum, apSum),
    };
  }

  // cash-position
  const totalCash = sumMoney(banks.map((b) => b.ledgerBalance));
  return {
    key: 'cash-position',
    title: 'Cash Position Report',
    subtitle: 'Bank & Petty Cash ledger balances vs last bank statements',
    columns: [
      { header: 'Bank Account', align: 'left' },
      { header: 'Ledger Balance (TZS)', align: 'right' },
      { header: 'Statement Balance (TZS)', align: 'right' },
    ],
    sections: [
      {
        title: 'Cash & Bank Accounts',
        rows: banks.map((b) => ({ code: b.accountNumber, label: b.name, col1: b.ledgerBalance, col2: b.statementBalance })),
        totalLabel: 'Total Cash Available',
        totalValue: totalCash,
      },
    ],
    summaryLabel: 'Total Liquid Cash',
    summaryValue: totalCash,
  };
}
