import { useQuery } from '@tanstack/react-query';
import { listProjectSites, listProjects } from '../api/projects';
import { useAuth } from '../auth/AuthContext';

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
  const { companyId } = useAuth();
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

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <label htmlFor="project-picker" className="block text-xs font-medium text-[#0F172A] mb-1">
          Project
          {required && <span className="text-[#B91C1C] ml-0.5">*</span>}
        </label>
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
        <label htmlFor="site-picker" className="block text-xs font-medium text-[#0F172A] mb-1">
          Site
        </label>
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
    </div>
  );
}
