import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus } from 'lucide-react';
import { createProject, listProjects } from '../../api/projects';
import { useAuth } from '../../auth/AuthContext';
import { ContactPicker } from '../../components/ContactPicker';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { FilterBar } from '../../components/FilterBar';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatTZS, subMoney } from '../../lib/money';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

// helper check — wait let's check if percentOf exists in money.ts! Let's compute ratio cleanly via Number(expenses)/Number(budget) for progress bar width.

export function ProjectsListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [budget, setBudget] = useState('100000000.00');
  const [saving, setSaving] = useState(false);

  useListNewShortcut(() => setDrawerOpen(true), can('create_document'));

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: projects = [], isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'projects', { search: debouncedSearch }],
    queryFn: () => listProjects(companyId || 'comp-mlima', debouncedSearch),
    enabled: !!companyId,
  });

  const handleCreate = async () => {
    if (!name.trim() || !companyId) return;
    setSaving(true);
    try {
      const created = await createProject(companyId, {
        code: code.trim() || `PRJ-${Date.now().toString().slice(-3)}`,
        name: name.trim(),
        clientId,
        clientName: clientName || 'Direct Client',
        budget,
        startDate: '2026-12-01',
        endDate: '2027-11-30',
        status: 'active',
      });
      await qc.invalidateQueries({ queryKey: [companyId, 'projects'] });
      setDrawerOpen(false);
      setCode('');
      setName('');
      pushToast({ title: 'Project created', message: created.name, variant: 'success' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Projects & Sites"
        subtitle="Track construction contract budgets, site supervisors, income, and direct costs"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Project
            </button>
          ) : undefined
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search project code or name..." />

      {error ? (
        <ErrorBanner error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-44 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {projects.map((p) => {
            const pct = Number(p.budget) > 0 ? Math.min(100, Math.round((Number(p.expenses) / Number(p.budget)) * 100)) : 0;
            const profit = subMoney(p.income, p.expenses);
            return (
              <div
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="card-surface p-4 hover:border-[#1E5AA8] cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-[#64748B]">
                      {p.number ? `${p.number} · ` : ''}{p.code}
                    </div>
                    <h2 className="text-base font-semibold text-[#0F172A] mt-0.5">{p.name}</h2>
                    <div className="text-xs text-[#64748B] mt-0.5">{p.clientName}</div>
                  </div>
                  <StatusChip status={p.status} />
                </div>

                <div className="mt-4">
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#64748B]">Cost vs Budget ({pct}%)</span>
                    <span className="tabular-nums font-medium">{formatTZS(p.expenses)} / {formatTZS(p.budget)}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${pct > 90 ? 'bg-[#B45309]' : 'bg-[#1E5AA8]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#E2E8F0] grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[#64748B]">Income</div>
                    <div className="font-semibold tabular-nums mt-0.5">{formatTZS(p.income)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Profit</div>
                    <div className="font-semibold tabular-nums text-[#15803D] mt-0.5">{formatTZS(profit)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[#64748B]">Sites</div>
                    <div className="inline-flex items-center gap-1 font-medium text-[#0F172A] mt-0.5">
                      <MapPin className="w-3 h-3 text-[#64748B]" />
                      {p.sites.length}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Drawer open={drawerOpen} title="New Construction Project" onClose={() => setDrawerOpen(false)}>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Project Code</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g., PRJ-DAR-05"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
            <p className="text-[11px] text-[#64748B] mt-1">A project number (PRJ-YYYY-00001) is auto-assigned on creation.</p>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Project Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Bagamoyo Jetty Extension"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <ContactPicker
            label="Client"
            type="client"
            value={clientId}
            onChange={(c) => {
              setClientId(c?.id ?? '');
              setClientName(c?.name ?? '');
            }}
          />
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Contract Budget (TZS)</label>
            <MoneyInput value={budget} onChange={setBudget} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDrawerOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !name.trim()}
              onClick={handleCreate}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {saving ? 'Saving...' : 'Create Project'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
