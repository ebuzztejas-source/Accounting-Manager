import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus } from 'lucide-react';
import { listExpenses } from '../../api/expenses';
import { getProject, getProjectSummary, upsertProjectSite } from '../../api/projects';
import { listBills } from '../../api/purchases';
import { listInvoices } from '../../api/sales';
import type { Site } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { formatTZS, subMoney, sumMoney } from '../../lib/money';
import { ProjectFilesPanel } from './ProjectFilesPanel';

export function ProjectDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'sites' | 'pnl' | 'documents'>('sites');
  const [siteDrawerOpen, setSiteDrawerOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<Site | null>(null);
  const [siteName, setSiteName] = useState('');
  const [siteLoc, setSiteLoc] = useState('');
  const [siteSup, setSiteSup] = useState('');
  const [siteStatus, setSiteStatus] = useState<Site['status']>('active');
  const [savingSite, setSavingSite] = useState(false);

  const { data: project, isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'projects', 'detail', id],
    queryFn: () => getProject(id!),
    enabled: !!id,
  });

  const { data: summary } = useQuery({
    queryKey: [companyId, 'projects', 'summary', id],
    queryFn: () => getProjectSummary(id!),
    enabled: !!id,
  });

  const { data: invData } = useQuery({
    queryKey: ['project-invoices', companyId, id],
    queryFn: () => listInvoices({ companyId: companyId || 'comp-mlima', projectId: id, limit: 100 }),
    enabled: !!companyId && !!id,
  });

  const { data: billData } = useQuery({
    queryKey: ['project-bills', companyId, id],
    queryFn: () => listBills({ companyId: companyId || 'comp-mlima', projectId: id, limit: 100 }),
    enabled: !!companyId && !!id,
  });

  const { data: expData } = useQuery({
    queryKey: ['project-expenses', companyId, id],
    queryFn: () => listExpenses({ companyId: companyId || 'comp-mlima', projectId: id, limit: 100 }),
    enabled: !!companyId && !!id,
  });

  const openSiteModal = (site?: Site) => {
    setEditingSite(site ?? null);
    setSiteName(site?.name ?? '');
    setSiteLoc(site?.location ?? '');
    setSiteSup(site?.supervisor ?? '');
    setSiteStatus(site?.status ?? 'active');
    setSiteDrawerOpen(true);
  };

  const handleSaveSite = async () => {
    if (!project || !siteName.trim()) return;
    setSavingSite(true);
    try {
      await upsertProjectSite(project.id, {
        id: editingSite?.id,
        name: siteName.trim(),
        location: siteLoc.trim(),
        supervisor: siteSup.trim(),
        status: siteStatus,
      });
      await qc.invalidateQueries({ queryKey: [companyId, 'projects', 'detail', id] });
      setSiteDrawerOpen(false);
      pushToast({ title: editingSite ? 'Site updated' : 'Site added', variant: 'success' });
    } finally {
      setSavingSite(false);
    }
  };

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (error || !project) return <ErrorBanner error={error ?? new Error('Project not found')} onRetry={() => refetch()} />;

  const income = summary?.income ?? project.income;
  const expensesTotal = summary?.expenses ?? project.expenses;
  const profit = summary?.profit ?? subMoney(project.income, project.expenses);
  const pct = summary?.budgetUsedPct != null
    ? Math.min(100, Math.round(summary.budgetUsedPct))
    : Number(project.budget) > 0
      ? Math.min(100, Math.round((Number(project.expenses) / Number(project.budget)) * 100))
      : 0;

  const invoices = invData?.items ?? [];
  const bills = billData?.items ?? [];
  const expenses = expData?.items ?? [];

  const billedNet = sumMoney(invoices.filter((i) => i.status !== 'void').map((i) => i.subtotal));
  const billsNet = sumMoney(bills.filter((b) => b.status !== 'void').map((b) => b.subtotal));
  const expNet = sumMoney(expenses.filter((e) => e.status !== 'void').map((e) => e.subtotal));
  const totalCostsNet = sumMoney([billsNet, expNet]);

  return (
    <div>
      <PageHeader
        title={`${project.number ? `${project.number} — ` : ''}${project.code} — ${project.name}`}
        subtitle={`${project.clientName} · ${formatDate(project.startDate)} to ${formatDate(project.endDate)}`}
        backTo="/projects"
        backLabel="Back to Projects"
        primaryAction={
          can('edit_document') ? (
            <button
              type="button"
              onClick={() => openSiteModal()}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              Add Site
            </button>
          ) : undefined
        }
      />

      {/* Budget Progress Bar */}
      <div className="card-surface p-4 mb-5">
        <div className="flex items-center justify-between text-sm mb-2">
          <span className="font-medium text-[#0F172A]">Contract Budget Utilisation ({pct}%)</span>
          <span className="tabular-nums text-[#64748B]">
            Spent {formatTZS(expensesTotal)} of {formatTZS(project.budget)}
          </span>
        </div>
        <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div className={`h-full ${pct > 90 ? 'bg-[#B45309]' : 'bg-[#1E5AA8]'}`} style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* Income, Expenses, Profit Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <KpiCard label="Project Income" value={income} helperText="Certified invoices" />
        <KpiCard label="Project Expenses" value={expensesTotal} helperText="Bills, site expenses & labour" />
        <KpiCard label="Gross Project Profit" value={profit} helperText="Income minus expenses" />
      </div>

      <Tabs
        className="mb-4"
        activeTab={tab}
        onChange={(t) => setTab(t as typeof tab)}
        tabs={[
          { id: 'sites', label: 'Sites', count: project.sites.length },
          { id: 'pnl', label: 'Profit & Loss' },
          { id: 'documents', label: 'Documents', count: invoices.length + bills.length + expenses.length },
        ]}
      />

      {tab === 'sites' && (
        <div className="card-surface overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Site Name</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Location</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Supervisor</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Status</th>
                <th scope="col" className="px-4 py-2.5 text-right text-xs font-semibold text-[#64748B]">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {project.sites.map((s) => (
                <tr key={s.id} className="h-[40px] hover:bg-[#F1F5F9]">
                  <td className="px-4 py-2 font-medium text-[#0F172A]">{s.name}</td>
                  <td className="px-4 py-2 text-[#64748B]">{s.location}</td>
                  <td className="px-4 py-2">{s.supervisor}</td>
                  <td className="px-4 py-2"><StatusChip status={s.status} /></td>
                  <td className="px-4 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => openSiteModal(s)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'pnl' && (
        <div className="card-surface overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Line Item (Excl. VAT)</th>
                <th scope="col" className="px-4 py-2.5 text-right text-xs font-semibold text-[#64748B]">Amount (TZS)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              <tr className="h-[40px]">
                <td className="px-4 py-2 font-medium">Billed Sales Certificates ({invoices.length})</td>
                <td className="px-4 py-2 text-right"><MoneyCell amount={billedNet} /></td>
              </tr>
              <tr className="h-[40px]">
                <td className="px-4 py-2">Supplier Bills & Subcontractors ({bills.length})</td>
                <td className="px-4 py-2 text-right"><MoneyCell amount={billsNet} /></td>
              </tr>
              <tr className="h-[40px]">
                <td className="px-4 py-2">Site Direct Expenses ({expenses.length})</td>
                <td className="px-4 py-2 text-right"><MoneyCell amount={expNet} /></td>
              </tr>
              <tr className="h-[44px] bg-slate-50 font-semibold">
                <td className="px-4 py-2">Net Project Contribution</td>
                <td className="px-4 py-2 text-right text-[#15803D]"><MoneyCell amount={subMoney(billedNet, totalCostsNet)} /></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tab === 'documents' && (
        <div className="space-y-4">
        <ProjectFilesPanel projectId={project.id} projectName={project.name} />
        <div className="card-surface overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Type</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Number</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Date</th>
                <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-[#64748B]">Status</th>
                <th scope="col" className="px-4 py-2.5 text-right text-xs font-semibold text-[#64748B]">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {invoices.map((i) => (
                <tr key={i.id} onClick={() => navigate(`/sales/invoices/${i.id}`)} className="h-[40px] hover:bg-[#F1F5F9] cursor-pointer">
                  <td className="px-4 py-2 text-xs text-[#64748B]">Invoice</td>
                  <td className="px-4 py-2 font-medium text-[#1E5AA8]">{i.number}</td>
                  <td className="px-4 py-2 tabular-nums">{formatDate(i.issueDate)}</td>
                  <td className="px-4 py-2"><StatusChip status={i.status} /></td>
                  <td className="px-4 py-2 text-right"><MoneyCell amount={i.total} /></td>
                </tr>
              ))}
              {bills.map((b) => (
                <tr key={b.id} onClick={() => navigate(`/purchases/bills/${b.id}`)} className="h-[40px] hover:bg-[#F1F5F9] cursor-pointer">
                  <td className="px-4 py-2 text-xs text-[#64748B]">Bill</td>
                  <td className="px-4 py-2 font-medium text-[#1E5AA8]">{b.number}</td>
                  <td className="px-4 py-2 tabular-nums">{formatDate(b.issueDate)}</td>
                  <td className="px-4 py-2"><StatusChip status={b.status} /></td>
                  <td className="px-4 py-2 text-right"><MoneyCell amount={b.total} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
      )}

      <Drawer
        open={siteDrawerOpen}
        title={editingSite ? 'Edit Project Site' : 'Add Project Site'}
        onClose={() => setSiteDrawerOpen(false)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Site Name *</label>
            <input
              type="text"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              placeholder="e.g., Site C: External Civil Works"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Location</label>
            <input
              type="text"
              value={siteLoc}
              onChange={(e) => setSiteLoc(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Site Engineer / Supervisor</label>
            <input
              type="text"
              value={siteSup}
              onChange={(e) => setSiteSup(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Status</label>
            <select
              value={siteStatus}
              onChange={(e) => setSiteStatus(e.target.value as Site['status'])}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="on_hold">On Hold</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSiteDrawerOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={savingSite || !siteName.trim()}
              onClick={handleSaveSite}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {savingSite ? 'Saving...' : 'Save Site'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
