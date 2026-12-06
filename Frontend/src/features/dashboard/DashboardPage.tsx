import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, RefreshCw } from 'lucide-react';
import {
  getDashboardWidget,
  type DashboardWidget,
  type DashboardWidgetData,
} from '../../api/dashboard';
import { useAuth } from '../../auth/AuthContext';
import { ChartCard } from '../../components/ChartCard';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton, TableSkeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

function useWidget(companyId: string | null, widget: DashboardWidget) {
  return useQuery({
    queryKey: ['dashboard-widget', companyId, widget],
    queryFn: () => getDashboardWidget(companyId || 'comp-mlima', widget),
    enabled: !!companyId,
    retry: 1,
  });
}

/** Per-widget error card — one failed widget never blanks the dashboard. */
function WidgetError({ query, label }: { query: UseQueryResult<DashboardWidgetData>; label: string }) {
  if (!query.error) return null;
  return (
    <div className="card-surface p-4 border border-red-200 bg-red-50/40">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-[#B91C1C]">{label} failed to load</div>
          <div className="text-xs text-[#7F1D1D] mt-0.5">
            {query.error instanceof Error ? query.error.message : 'Unknown error'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] rounded-[6px] hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();

  const plQuery = useWidget(companyId, 'pl');
  const balancesQuery = useWidget(companyId, 'balances');
  const cashQuery = useWidget(companyId, 'cash');
  const overviewQuery = useWidget(companyId, 'overview');
  const activityQuery = useWidget(companyId, 'activity');

  const pl = plQuery.data?.pl;
  const balances = balancesQuery.data?.balances;
  const cash = cashQuery.data?.cash;
  const overview = overviewQuery.data?.overview;
  const activity = activityQuery.data?.activity;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Financial overview across projects, receivables, payables, and bank balances"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={() => navigate('/sales/invoices/new')}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
          ) : undefined
        }
      />

      {/* KPI row — each group loads independently */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-5">
        {plQuery.isLoading ? (
          <>
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </>
        ) : plQuery.error ? (
          <div className="sm:col-span-2">
            <WidgetError query={plQuery} label="Sales & expenses" />
          </div>
        ) : pl ? (
          <>
            <KpiCard label="Sales this month" value={pl.salesThisMonth} previousValue={pl.salesLastMonth} />
            <KpiCard
              label="Expenses this month"
              value={pl.expensesThisMonth}
              previousValue={pl.expensesLastMonth}
              invertTrendColor
            />
          </>
        ) : null}

        {balancesQuery.isLoading ? (
          <>
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </>
        ) : balancesQuery.error ? (
          <div className="sm:col-span-2">
            <WidgetError query={balancesQuery} label="Receivables & payables" />
          </div>
        ) : balances ? (
          <>
            <KpiCard label="Receivables" value={balances.receivables} />
            <KpiCard label="Payables" value={balances.payables} invertTrendColor />
          </>
        ) : null}

        {cashQuery.isLoading ? (
          <Skeleton className="h-28 w-full" />
        ) : cashQuery.error ? (
          <WidgetError query={cashQuery} label="Cash balance" />
        ) : cash ? (
          <KpiCard label="Cash balance" value={cash.cashBalance} />
        ) : null}
      </div>

      {/* Charts & Profit by Project */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
        <ChartCard
          title="12-Month Sales vs Expenses"
          subtitle="Monthly billed certificates vs direct costs & expenses (TZS)"
          className="lg:col-span-2"
        >
          {overviewQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : overviewQuery.error ? (
            <WidgetError query={overviewQuery} label="Sales & expense chart" />
          ) : overview ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.monthlySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={{ stroke: '#E2E8F0' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `${Math.round(v / 1000000)}M`}
                  />
                  <Tooltip
                    formatter={(val) => formatTZS(String(val ?? 0))}
                    contentStyle={{ borderColor: '#E2E8F0', borderRadius: 6, fontSize: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="sales" name="Sales" fill="#1E5AA8" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="expenses" name="Expenses" fill="#0E9F8E" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
        </ChartCard>

        <div className="card-surface p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Profit by Project (Top 5)</h2>
              <p className="text-xs text-[#64748B]">Current month net profit</p>
            </div>
            <Link to="/projects" className="text-xs font-medium text-[#1E5AA8] hover:underline">
              All projects
            </Link>
          </div>
          {overviewQuery.isLoading ? (
            <Skeleton className="h-56 w-full" />
          ) : overviewQuery.error ? (
            <WidgetError query={overviewQuery} label="Profit by project" />
          ) : overview ? (
            overview.topProjects.length === 0 ? (
              <div className="text-sm text-[#64748B] py-6 text-center">No project activity this month.</div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {overview.topProjects.map((p) => (
                  <Link
                    key={p.id}
                    to={`/projects/${p.id}`}
                    className="py-2.5 flex items-center justify-between gap-2 hover:bg-[#F1F5F9] px-1.5 -mx-1.5 rounded-[4px]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#0F172A] truncate">{p.name}</div>
                    </div>
                    <MoneyCell amount={p.profit} className="text-sm font-semibold text-[#15803D]" />
                  </Link>
                ))}
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* Overdue Invoices, Recent Activity, Cash by Account */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card-surface overflow-hidden lg:col-span-2">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Overdue Invoices</h2>
              <p className="text-xs text-[#64748B]">Certificates past payment due date</p>
            </div>
            <Link to="/sales/invoices" className="text-xs font-medium text-[#1E5AA8] hover:underline">
              View all invoices
            </Link>
          </div>
          {overviewQuery.isLoading ? (
            <div className="p-4">
              <TableSkeleton rows={4} cols={5} />
            </div>
          ) : overviewQuery.error ? (
            <div className="p-4">
              <WidgetError query={overviewQuery} label="Overdue invoices" />
            </div>
          ) : !overview ? null : overview.overdueInvoices.length === 0 ? (
            <div className="p-6 text-sm text-[#64748B]">No overdue invoices right now.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                  <tr>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Invoice</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Client</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Due Date</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Status</th>
                    <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {overview.overdueInvoices.map((inv) => (
                    <tr
                      key={inv.id}
                      onClick={() => navigate(`/sales/invoices/${inv.id}`)}
                      className="h-[40px] hover:bg-[#F1F5F9] cursor-pointer"
                    >
                      <td className="px-3.5 py-2 font-medium text-[#1E5AA8] whitespace-nowrap">{inv.number}</td>
                      <td className="px-3.5 py-2 truncate max-w-[190px]">{inv.clientName}</td>
                      <td className="px-3.5 py-2 tabular-nums whitespace-nowrap text-[#64748B]">{formatDate(inv.dueDate)}</td>
                      <td className="px-3.5 py-2"><StatusChip status={inv.status} /></td>
                      <td className="px-3.5 py-2 text-right"><MoneyCell amount={inv.balanceDue} className="font-medium" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-4">
          {/* Cash by Account */}
          <div className="card-surface p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">Cash by Account</h2>
              <Link to="/banking/accounts" className="text-xs font-medium text-[#1E5AA8] hover:underline">
                Banking
              </Link>
            </div>
            {cashQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : cashQuery.error ? (
              <WidgetError query={cashQuery} label="Cash by account" />
            ) : cash ? (
              cash.cashByAccount.length === 0 ? (
                <div className="text-sm text-[#64748B] py-4 text-center">No bank accounts.</div>
              ) : (
                <div className="divide-y divide-[#E2E8F0]">
                  {cash.cashByAccount.map((b) => (
                    <div key={b.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#0F172A] truncate">{b.name}</div>
                        <div className="text-xs text-[#64748B] tabular-nums">{b.accountNumber}</div>
                      </div>
                      <MoneyCell amount={b.ledgerBalance} className="text-sm font-semibold" />
                    </div>
                  ))}
                </div>
              )
            ) : null}
          </div>

          {/* Recent Activity */}
          <div className="card-surface p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">Recent Activity</h2>
              <Link to="/audit" className="text-xs font-medium text-[#1E5AA8] hover:underline">
                Full log
              </Link>
            </div>
            {activityQuery.isLoading ? (
              <Skeleton className="h-36 w-full" />
            ) : activityQuery.error ? (
              <WidgetError query={activityQuery} label="Recent activity" />
            ) : activity ? (
              activity.recentActivity.length === 0 ? (
                <div className="text-sm text-[#64748B] py-4 text-center">No recent activity.</div>
              ) : (
                <div className="divide-y divide-[#E2E8F0]">
                  {activity.recentActivity.map((act) => (
                    <div key={act.id} className="py-2">
                      <div className="text-xs font-medium text-[#0F172A]">{act.summary}</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        {act.userName} · {formatDateTime(act.timestamp)}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
