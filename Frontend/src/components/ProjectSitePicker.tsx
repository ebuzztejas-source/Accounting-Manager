import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { createProject, listProjectSites, listProjects, upsertProjectSite } from '../api/projects';
import { useAuth } from '../auth/AuthContext';
import { useToast } from './Toast';

interface ProjectSitePickerProps {
  projectId: string;
  siteId?: string;
  onChangeProject: (projectId: string, projectName: string) => void;
  onChangeSite: (siteId: string, siteName: string) => void;
  disabled?: boolean;
  projectError?: string;
  required?: boolean;
}

export function ProjectSitePicker({
  projectId,
  siteId = '',
  onChangeProject,
  onChangeSite,
  disabled,
  projectError,
  required,
}: ProjectSitePickerProps) {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [quickAdd, setQuickAdd] = useState<'project' | 'site' | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectCode, setNewProjectCode] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteLocation, setNewSiteLocation] = useState('');
  const [saving, setSaving] = useState(false);

  const { data: projects = [] } = useQuery({
    queryKey: ['projects-picker', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });
  const { data: sites = [] } = useQuery({
    queryKey: ['project-sites-picker', companyId, projectId],
    queryFn: () => listProjectSites(projectId),
    enabled: !!companyId && !!projectId,
  });

  const canQuickAdd = !disabled && can('create_document');

  const handleAddProject = async () => {
    if (!newProjectName.trim() || !companyId) return;
    setSaving(true);
    try {
      const created = await createProject(companyId, {
        code: newProjectCode.trim() || `PRJ-${Date.now().toString().slice(-4)}`,
        name: newProjectName.trim(),
        clientId: '',
        clientName: '',
        budget: '0.00',
        startDate: '',
        endDate: '',
        status: 'active',
      });
      await qc.invalidateQueries({ queryKey: ['projects-picker', companyId] });
      await qc.invalidateQueries({ queryKey: ['projects'] });
      onChangeProject(created.id, created.name);
      onChangeSite('', '');
      setQuickAdd(null);
      setNewProjectName('');
      setNewProjectCode('');
      pushToast({ title: 'Project added', message: created.name, variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Could not add project', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddSite = async () => {
    if (!newSiteName.trim() || !projectId) return;
    setSaving(true);
    try {
      await upsertProjectSite(projectId, {
        name: newSiteName.trim(),
        location: newSiteLocation.trim(),
        supervisor: '',
        status: 'active',
      });
      await qc.invalidateQueries({ queryKey: ['project-sites-picker', companyId, projectId] });
      const refreshed = await listProjectSites(projectId);
      const created = [...refreshed].reverse().find((s) => s.name === newSiteName.trim());
      if (created) onChangeSite(created.id, created.name);
      setQuickAdd(null);
      setNewSiteName('');
      setNewSiteLocation('');
      pushToast({ title: 'Site added', message: newSiteName.trim(), variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Could not add site', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="project-picker" className="block text-xs font-medium text-[#0F172A]">
            Project
            {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
          </label>
          {canQuickAdd && (
            <button
              type="button"
              onClick={() => setQuickAdd('project')}
              className="inline-flex items-center gap-0.5 text-xs font-medium text-[#1E5AA8] hover:underline"
            >
              <Plus className="w-3 h-3" />
              Quick add
            </button>
          )}
        </div>
        <select
          id="project-picker"
          disabled={disabled}
          value={projectId}
          onChange={(e) => {
            const p = projects.find((item) => item.id === e.target.value);
            onChangeProject(p?.id ?? '', p?.name ?? '');
            onChangeSite('', '');
          }}
          className={`w-full h-9 px-2.5 text-sm bg-white border rounded-[6px] text-[#0F172A] focus:outline-none disabled:bg-slate-50 ${
            projectError ? 'border-[#B91C1C]' : 'border-[#E2E8F0] focus:border-[#1E5AA8]'
          }`}
        >
          <option value="">Select project...</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        {projectError && <p className="text-xs text-[#B91C1C] mt-1">{projectError}</p>}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="site-picker" className="block text-xs font-medium text-[#0F172A]">
            Site
          </label>
          {canQuickAdd && projectId && (
            <button
              type="button"
              onClick={() => setQuickAdd('site')}
              className="inline-flex items-center gap-0.5 text-xs font-medium text-[#1E5AA8] hover:underline"
            >
              <Plus className="w-3 h-3" />
              Quick add
            </button>
          )}
        </div>
        <select
          id="site-picker"
          disabled={disabled || sites.length === 0}
          value={siteId}
          onChange={(e) => {
            const s = sites.find((item) => item.id === e.target.value);
            onChangeSite(s?.id ?? '', s?.name ?? '');
          }}
          className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50 disabled:text-[#64748B]"
        >
          <option value="">{sites.length === 0 ? 'All / General site' : 'Select site (optional)...'}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {quickAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Quick add {quickAdd === 'project' ? 'project' : 'site'}
              </h3>
              <button type="button" onClick={() => setQuickAdd(null)} className="text-[#64748B] hover:text-[#0F172A]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              {quickAdd === 'project' ? (
                <>
                  <div>
                    <label htmlFor="qa-project-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Project Name *
                    </label>
                    <input
                      id="qa-project-name"
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="e.g., Mwanza Warehouse Build"
                      className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                    />
                  </div>
                  <div>
                    <label htmlFor="qa-project-code" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Project Code
                    </label>
                    <input
                      id="qa-project-code"
                      type="text"
                      value={newProjectCode}
                      onChange={(e) => setNewProjectCode(e.target.value)}
                      placeholder="Auto-generated if blank"
                      className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label htmlFor="qa-site-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Site Name *
                    </label>
                    <input
                      id="qa-site-name"
                      type="text"
                      value={newSiteName}
                      onChange={(e) => setNewSiteName(e.target.value)}
                      placeholder="e.g., Block A Foundation"
                      className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                    />
                  </div>
                  <div>
                    <label htmlFor="qa-site-location" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Location
                    </label>
                    <input
                      id="qa-site-location"
                      type="text"
                      value={newSiteLocation}
                      onChange={(e) => setNewSiteLocation(e.target.value)}
                      placeholder="e.g., Plot 12, DSM"
                      className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                    />
                  </div>
                </>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setQuickAdd(null)}
                className="px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || (quickAdd === 'project' ? !newProjectName.trim() : !newSiteName.trim())}
                onClick={quickAdd === 'project' ? handleAddProject : handleAddSite}
                className="px-3.5 py-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save & Select'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
