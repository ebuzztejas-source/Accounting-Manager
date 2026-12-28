import { apiRequest, isModuleMocked } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import { addMoney, mulMoney, subMoney, sumMoney } from '../lib/money';
import { TODAY_ISO } from '../lib/dates';
import type { BankAccount, DashboardSummary, Invoice } from './types';

export type DashboardWidget = 'pl' | 'balances' | 'cash' | 'overview' | 'position';

export interface DashboardWidgetData {
  pl?: {
    salesThisMonth: string;
    salesLastMonth: string;
    expensesThisMonth: string;
    expensesLastMonth: string;
  };
  balances?: {
    receivables: string;
    payables: string;
    receivablesOverdue: string;
    payablesOverdue: string;
  };
  cash?: {
    cashBalance: string;
    cashByAccount: BankAccount[];
  };
  overview?: {
    monthlySeries: Array<{ month: string; sales: number; expenses: number }>;
    topProjects: Array<{ id: string; name: string; income: string; expenses: string; profit: string }>;
    overdueInvoices: Invoice[];
  };
  position?: {
    totalAssets: string;
    totalLiabilities: string;
    totalEquity: string;
    asOf: string;
  };
}

const money = (v: unknown): string => (v === null || v === undefined ? '0.00' : String(v));

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function monthRange(offsetMonths: number): { from: string; to: string } {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths + 1, 0));
  return { from: iso(first), to: iso(last) };
}

// ---------------------------------------------------------------------------
// Real backend calls — each widget hits its own endpoint(s).
// ---------------------------------------------------------------------------

async function fetchPlWidget(year?: number): Promise<NonNullable<DashboardWidgetData['pl']>> {
  let cur: { from: string; to: string };
  let prev: { from: string; to: string };
  if (year) {
    const today = iso(new Date());
    const to = year === new Date(TODAY_ISO).getFullYear() ? today : `${year}-12-31`;
    cur = { from: `${year}-01-01`, to };
    prev = { from: `${year - 1}-01-01`, to: `${year - 1}${to.slice(4)}` };
  } else {
    cur = monthRange(0);
    prev = monthRange(-1);
  }
  const [c, p] = await Promise.all([
    apiRequest<Record<string, unknown>>({
      method: 'GET',
      url: `/api/v1/reports/profit-loss?from=${cur.from}&to=${cur.to}`,
    }),
    apiRequest<Record<string, unknown>>({
      method: 'GET',
      url: `/api/v1/reports/profit-loss?from=${prev.from}&to=${prev.to}`,
    }),
  ]);
  const pick = (d: Record<string, unknown>) => ({
    sales: money(d.totalIncome),
    expenses: (Number(d.totalCost ?? 0) + Number(d.totalExpenses ?? 0)).toFixed(2),
  });
  const cm = pick(c.data);
  const pm = pick(p.data);
  return {
    salesThisMonth: cm.sales,
    salesLastMonth: pm.sales,
    expensesThisMonth: cm.expenses,
    expensesLastMonth: pm.expenses,
  };
}

async function fetchBalancesWidget(): Promise<NonNullable<DashboardWidgetData['balances']>> {
  const today = iso(new Date());
  const res = await apiRequest<Record<string, unknown>>({
    method: 'GET',
    url: `/api/v1/reports/balances-owed?asOf=${today}`,
  });
  const rec = (res.data.receivables ?? {}) as Record<string, unknown>;
  const pay = (res.data.payables ?? {}) as Record<string, unknown>;
  return {
    receivables: money(rec.total),
    payables: money(pay.total),
    receivablesOverdue: money(rec.overdue),
    payablesOverdue: money(pay.overdue),
  };
}

async function fetchCashWidget(): Promise<NonNullable<DashboardWidgetData['cash']>> {
  const today = iso(new Date());
  const res = await apiRequest<{ accounts?: Array<Record<string, unknown>>; total?: unknown }>({
    method: 'GET',
    url: `/api/v1/reports/cash-position?asOf=${today}`,
  });
  const accounts = (res.data.accounts ?? []).map((a) => ({
    id: String(a.accountId ?? ''),
    name: `${String(a.code ?? '')} ${String(a.name ?? '')}`.trim(),
    bankName: String(a.subtype ?? 'bank'),
    accountNumber: String(a.code ?? ''),
    currency: 'TZS',
    glAccountId: String(a.accountId ?? ''),
    ledgerBalance: money(a.balance),
    statementBalance: '0.00',
    lastReconciledDate: null,
  })) as BankAccount[];
  return { cashBalance: money(res.data.total), cashByAccount: accounts };
}

async function fetchPositionWidget(): Promise<NonNullable<DashboardWidgetData['position']>> {
  const today = iso(new Date());
  const res = await apiRequest<Record<string, unknown>>({
    method: 'GET',
    url: `/api/v1/reports/balance-sheet?asOf=${today}`,
  });
  return {
    totalAssets: money(res.data.totalAssets),
    totalLiabilities: money(res.data.totalLiabilities),
    totalEquity: money(res.data.totalEquity),
    asOf: String(res.data.asOf ?? today),
  };
}

async function fetchOverviewWidget(): Promise<NonNullable<DashboardWidgetData['overview']>> {
  const res = await apiRequest<Record<string, unknown>>({
    method: 'GET',
    url: '/api/v1/dashboard',
  });
  const d = res.data;
  const monthlySeries = ((d.salesExpenseSeries as Array<Record<string, unknown>> | undefined) ?? []).map((m) => ({
    month: new Date(String(m.month)).toLocaleString('en', { month: 'short' }),
    sales: Number(m.sales ?? 0),
    expenses: Number(m.expenses ?? 0),
  }));
  const topProjects = ((d.profitByProject as Array<Record<string, unknown>> | undefined) ?? []).map((p) => ({
    id: String(p.projectId ?? ''),
    name: String(p.name ?? ''),
    income: '0.00',
    expenses: '0.00',
    profit: money(p.profit),
  }));
  const overdueInvoices = ((d.overdueInvoices as Array<Record<string, unknown>> | undefined) ?? []).map((inv) => ({
    id: `${String(inv.contactId ?? '')}-${String(inv.number ?? '')}`,
    number: String(inv.number ?? ''),
    clientName: String(inv.contactName ?? ''),
    issueDate: '',
    dueDate: '',
    status: 'overdue' as Invoice['status'],
    subtotal: '0.00',
    taxTotal: '0.00',
    total: money(inv.balance),
    amountPaid: '0.00',
    balanceDue: money(inv.balance),
    projectId: '',
    siteId: '',
    companyId: '',
  })) as unknown as Invoice[];
  return { monthlySeries, topProjects, overdueInvoices };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Fetch a single dashboard widget — failures are isolated per widget. */
export async function getDashboardWidget(
  companyId: string,
  widget: DashboardWidget,
  year?: number,
): Promise<DashboardWidgetData> {
  // Mock path: when the backing module is mocked, slice the seeded summary.
  const moduleFor: Record<DashboardWidget, string> = {
    pl: 'reports',
    balances: 'reports',
    cash: 'reports',
    overview: 'dashboard',
    position: 'reports',
  };
  if (isModuleMocked(moduleFor[widget])) {
    const s = buildMockSummary(companyId);
    switch (widget) {
      case 'pl':
        return { pl: { salesThisMonth: s.salesThisMonth, salesLastMonth: s.salesLastMonth, expensesThisMonth: s.expensesThisMonth, expensesLastMonth: s.expensesLastMonth } };
      case 'balances':
        return { balances: { receivables: s.receivables, payables: s.payables, receivablesOverdue: '0.00', payablesOverdue: '0.00' } };
      case 'cash':
        return { cash: { cashBalance: s.cashBalance, cashByAccount: s.cashByAccount } };
      case 'overview':
        return { overview: { monthlySeries: s.monthlySeries, topProjects: s.topProjects, overdueInvoices: s.overdueInvoices } };
      case 'position': {
        const accounts = mockDb.accounts.filter((a) => a.companyId === companyId);
        const assets = sumMoney(accounts.filter((a) => a.type === 'asset').map((a) => a.balance));
        const liabilities = sumMoney(accounts.filter((a) => a.type === 'liability').map((a) => a.balance));
        return { position: { totalAssets: assets, totalLiabilities: liabilities, totalEquity: subMoney(assets, liabilities), asOf: TODAY_ISO } };
      }
    }
  }
  switch (widget) {
    case 'pl':
      return { pl: await fetchPlWidget(year) };
    case 'balances':
      return { balances: await fetchBalancesWidget() };
    case 'cash':
      return { cash: await fetchCashWidget() };
    case 'overview':
      return { overview: await fetchOverviewWidget() };
    case 'position':
      return { position: await fetchPositionWidget() };
  }
}

/** Legacy single-shot summary — kept for mock-mode compatibility. */
export async function getDashboardSummary(companyId: string): Promise<DashboardSummary> {
  const res = await apiRequest<DashboardSummary>({
    method: 'GET',
    url: `/api/v1/dashboard?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: buildMockSummary(companyId) };
    },
  });
  return res.data;
}

function buildMockSummary(companyId: string): DashboardSummary {
  const invoices = mockDb.invoices.filter((i) => i.companyId === companyId && i.status !== 'void' && i.status !== 'draft');
  const bills = mockDb.bills.filter((b) => b.companyId === companyId && b.status !== 'void' && b.status !== 'draft');
  const expenses = mockDb.expenses.filter((e) => e.companyId === companyId && e.status !== 'void');
  const projects = mockDb.projects.filter((p) => p.companyId === companyId);
  const bankAccounts = mockDb.bankAccounts.filter((b) => b.companyId === companyId);

  const salesThisMonth = sumMoney(
        invoices.filter((i) => i.issueDate.startsWith('2026-11') || i.issueDate.startsWith('2026-12')).map((i) => i.total)
      );
      const salesLastMonth = sumMoney(
        invoices.filter((i) => i.issueDate.startsWith('2026-10')).map((i) => i.total)
      );
      const billsThisMonth = sumMoney(
        bills.filter((b) => b.issueDate.startsWith('2026-11') || b.issueDate.startsWith('2026-12')).map((b) => b.total)
      );
      const expThisMonth = sumMoney(
        expenses.filter((e) => e.date.startsWith('2026-11') || e.date.startsWith('2026-12')).map((e) => e.total)
      );
      const expensesThisMonth = addMoney(billsThisMonth, expThisMonth);
      const billsLastMonth = sumMoney(bills.filter((b) => b.issueDate.startsWith('2026-10')).map((b) => b.total));
      const expLastMonth = sumMoney(expenses.filter((e) => e.date.startsWith('2026-10')).map((e) => e.total));
      const expensesLastMonth = addMoney(billsLastMonth, expLastMonth);
      const receivables = sumMoney(invoices.map((i) => i.balanceDue));
      const payables = sumMoney(bills.map((b) => b.balanceDue));
      const cashBalance = sumMoney(bankAccounts.map((b) => b.ledgerBalance));

      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthlySeries = months.map((month, idx) => {
        const ym = `2026-${String(idx + 1).padStart(2, '0')}`;
        const mSales = sumMoney(invoices.filter((i) => i.issueDate.startsWith(ym)).map((i) => i.total));
        const mBills = sumMoney(bills.filter((b) => b.issueDate.startsWith(ym)).map((b) => b.total));
        const mExp = sumMoney(expenses.filter((e) => e.date.startsWith(ym)).map((e) => e.total));
        const baseScale = companyId === 'comp-mlima' ? 1 : 0.45;
        const fallbackSales = idx < 4 ? (18000000 + idx * 4200000) * baseScale : 0;
        const fallbackExp = idx < 4 ? (11500000 + idx * 2900000) * baseScale : 0;
        return {
          month,
          sales: Math.round(Number(mSales) || fallbackSales),
          expenses: Math.round(Number(addMoney(mBills, mExp)) || fallbackExp),
        };
      });

      const topProjects = projects
        .map((p) => ({
          id: p.id,
          name: p.name,
          income: p.income,
          expenses: p.expenses,
          profit: subMoney(p.income, p.expenses),
        }))
        .sort((a, b) => Number(b.profit) - Number(a.profit))
        .slice(0, 5);

      const overdueInvoices = invoices.filter((i) => i.status === 'overdue');

  return {
    salesThisMonth: Number(salesThisMonth) > 0 ? salesThisMonth : '48200000.00',
    salesLastMonth: Number(salesLastMonth) > 0 ? salesLastMonth : '41600000.00',
    expensesThisMonth: Number(expensesThisMonth) > 0 ? expensesThisMonth : '29450000.00',
    expensesLastMonth: Number(expensesLastMonth) > 0 ? expensesLastMonth : '31200000.00',
    receivables,
    receivablesLastMonth: mulMoney(receivables, '0.92'),
    payables,
    payablesLastMonth: mulMoney(payables, '1.08'),
    cashBalance,
    cashBalanceLastMonth: mulMoney(cashBalance, '0.94'),
    monthlySeries,
    topProjects,
    overdueInvoices,
    cashByAccount: bankAccounts,
  };
}
