import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, MapPin, Paperclip, Plus } from 'lucide-react';
import { createProject, listProjects, updateProject } from '../../api/projects';
import type { Project } from '../../api/types';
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
import { ProjectFilesPanel } from './ProjectFilesPanel';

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

  const [filesProjectId, setFilesProjectId] = useState<string | null>(null);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [eCode, setECode] = useState('');
  const [eName, setEName] = useState('');
  const [eClientId, setEClientId] = useState('');
  const [eClientName, setEClientName] = useState('');
  const [eBudget, setEBudget] = useState('');
  const [eStatus, setEStatus] = useState<Project['status']>('active');
  const [eStartDate, setEStartDate] = useState('');
  const [eEndDate, setEEndDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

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

  const openEdit = (p: Project) => {
    setEditingProject(p);
    setECode(p.code);
    setEName(p.name);
    setEClientId(p.clientId);
    setEClientName(p.clientName);
    setEBudget(p.budget);
    setEStatus(p.status);
    setEStartDate(p.startDate);
    setEEndDate(p.endDate);
  };

  const handleUpdate = async () => {
    if (!editingProject || !eName.trim() || !companyId) return;
    setSavingEdit(true);
    try {
      const updated = await updateProject(editingProject.id, {
        code: eCode.trim() || editingProject.code,
        name: eName.trim(),
        clientId: eClientId,
        clientName: eClientName || 'Direct Client',
        budget: eBudget,
        status: eStatus,
        startDate: eStartDate,
        endDate: eEndDate,
      });
      await qc.invalidateQueries({ queryKey: [companyId, 'projects'] });
      setEditingProject(null);
      pushToast({ title: 'Project updated', message: updated.name, variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Could not update project',
        message: err instanceof Error ? err.message : 'Unexpected error',
        variant: 'error',
      });
    } finally {
      setSavingEdit(false);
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

                <div
                  className="mt-3 pt-3 border-t border-[#E2E8F0] flex items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {can('edit_document') ? (
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px]"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setFilesProjectId(filesProjectId === p.id ? null : p.id)}
                    className={`inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium rounded-[4px] ${
                      filesProjectId === p.id
                        ? 'text-[#1E5AA8] bg-[#EFF6FF]'
                        : 'text-[#0F172A] hover:bg-slate-100'
                    }`}
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    {filesProjectId === p.id ? 'Hide Files' : 'Files'}
                  </button>
                </div>

                {filesProjectId === p.id ? (
                  <div className="mt-3" onClick={(e) => e.stopPropagation()}>
                    <ProjectFilesPanel projectId={p.id} projectName={p.name} />
                  </div>
                ) : null}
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

      <Drawer
        open={!!editingProject}
        title={editingProject ? `Edit Project — ${editingProject.name}` : 'Edit Project'}
        onClose={() => setEditingProject(null)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Project Code</label>
            <input
              type="text"
              value={eCode}
              onChange={(e) => setECode(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Project Name *</label>
            <input
              type="text"
              value={eName}
              onChange={(e) => setEName(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <ContactPicker
            label="Client"
            type="client"
            value={eClientId}
            onChange={(c) => {
              setEClientId(c?.id ?? '');
              setEClientName(c?.name ?? '');
            }}
          />
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Contract Budget (TZS)</label>
            <MoneyInput value={eBudget} onChange={setEBudget} />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Status</label>
            <select
              value={eStatus}
              onChange={(e) => setEStatus(e.target.value as Project['status'])}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="active">Active</option>
              <option value="on_hold">On Hold</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="planning">Planning</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">Start Date</label>
              <input
                type="date"
                value={eStartDate}
                onChange={(e) => setEStartDate(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">End Date</label>
              <input
                type="date"
                value={eEndDate}
                onChange={(e) => setEEndDate(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditingProject(null)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={savingEdit || !eName.trim()}
              onClick={handleUpdate}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {savingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
