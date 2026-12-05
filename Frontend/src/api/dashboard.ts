import { addMoney, mulMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { DashboardSummary } from './types';

export async function getDashboardSummary(companyId: string): Promise<DashboardSummary> {
  const res = await apiRequest<DashboardSummary>({
    method: 'GET',
    url: `/api/v1/dashboard?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      const invoices = mockDb.invoices.filter((i) => i.companyId === companyId && i.status !== 'void' && i.status !== 'draft');
      const bills = mockDb.bills.filter((b) => b.companyId === companyId && b.status !== 'void' && b.status !== 'draft');
      const expenses = mockDb.expenses.filter((e) => e.companyId === companyId && e.status !== 'void');
      const projects = mockDb.projects.filter((p) => p.companyId === companyId);
      const bankAccounts = mockDb.bankAccounts.filter((b) => b.companyId === companyId);
      const auditLogs = mockDb.auditLogs.filter((a) => a.companyId === companyId).slice(0, 8);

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
        // Provide realistic baseline for early 2026 months if company is Mlima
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
        data: {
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
          recentActivity: auditLogs,
          cashByAccount: bankAccounts,
        },
      };
    },
  });
  return res.data;
}
