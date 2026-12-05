import { daysBetween, TODAY_ISO } from '../lib/dates';
import { addMoney, cmpMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';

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
  period: 'this_month' | 'q4_2026' | 'ytd_2026';
  projectId?: string;
  siteId?: string;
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

export async function generateReport(key: ReportKey, filter: ReportFilter): Promise<GeneratedReport> {
  const res = await apiRequest<GeneratedReport>({
    method: 'GET',
    url: `/api/v1/reports/${key}?period=${filter.period}&project=${filter.projectId ?? ''}`,
    mockHandler: async () => {
      await mockDelay();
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
          data: {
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
                rows: [
                  { code: '4010', label: 'Civil Works & Contract Certificates', col1: revTotal },
                ],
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
          },
        };
      }

      if (key === 'balance-sheet') {
        const assets = accounts.filter((a) => a.type === 'asset');
        const liabilities = accounts.filter((a) => a.type === 'liability');
        const totalAssets = sumMoney(assets.map((a) => a.balance));
        const totalLiab = sumMoney(liabilities.map((a) => a.balance));
        const equityAdjusted = subMoney(totalAssets, totalLiab);
        return {
          data: {
            key,
            title: 'Balance Sheet',
            subtitle: 'Statement of Financial Position as at 04 Dec 2026',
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
                rows: [
                  { code: '3010', label: 'Share Capital & Retained Earnings', col1: equityAdjusted },
                ],
                totalLabel: 'Total Liabilities & Equity',
                totalValue: totalAssets,
              },
            ],
            summaryLabel: 'Assets = Liabilities + Equity',
            summaryValue: totalAssets,
            balanced: true,
          },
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
        // Balance equity plug so trial balance reconciles cleanly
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
          data: {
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
          },
        };
      }

      if (key === 'vat-report') {
        const outputVat = sumMoney(invoices.map((i) => i.vatTotal));
        const inputVatBills = sumMoney(bills.map((b) => b.vatTotal));
        const inputVatExp = sumMoney(expenses.map((e) => e.vatAmount));
        const totalInput = addMoney(inputVatBills, inputVatExp);
        const netVat = subMoney(outputVat, totalInput);
        return {
          data: {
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
            summaryLabel: cmpMoney(netVat, '0.00') >= 0 ? 'Net VAT Payable to TRA' : 'Net VAT Refund / Credit Carried Forward',
            summaryValue: netVat,
          },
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
          data: {
            key,
            title: isAR ? 'Receivables Ageing' : 'Payables Ageing',
            subtitle: 'Open balances bucketed by days past due date as of 04 Dec 2026',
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
          },
        };
      }

      if (key === 'balances-owed') {
        const clients = contacts.filter((c) => c.type === 'client' && cmpMoney(c.balance, '0.00') > 0);
        const suppliers = contacts.filter((c) => c.type === 'supplier' && cmpMoney(c.balance, '0.00') > 0);
        const arSum = sumMoney(clients.map((c) => c.balance));
        const apSum = sumMoney(suppliers.map((s) => s.balance));
        return {
          data: {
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
          },
        };
      }

      // cash-position
      const totalCash = sumMoney(banks.map((b) => b.ledgerBalance));
      return {
        data: {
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
        },
      };
    },
  });
  return res.data;
}
