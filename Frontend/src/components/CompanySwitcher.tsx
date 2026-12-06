import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Building2, Check, ChevronDown } from 'lucide-react';
import { listCompanies } from '../api/companies';
import { useAuth } from '../auth/AuthContext';
import { useToast } from './Toast';

export function CompanySwitcher() {
  const { companyId, setCompanyId } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  const { data: companies = [] } = useQuery({
    queryKey: ['companies'],
    queryFn: listCompanies,
  });

  const active = companies.find((c) => c.id === companyId) ?? companies[0];

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleSelect = async (id: string, name: string) => {
    setCompanyId(id);
    setOpen(false);
    await qc.clear();
    pushToast({ title: 'Company switched', message: `Active ledger: ${name}`, variant: 'info' });
    navigate('/');
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white hover:bg-slate-50 text-left max-w-[260px]"
        aria-expanded={open}
        aria-label="Switch company"
      >
        <Building2 className="w-4 h-4 text-[#1E5AA8] shrink-0" />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#0F172A] truncate">
            {active ? active.name : 'Select company'}
          </div>
          {active && (
            <div className="text-[11px] text-[#64748B] tabular-nums truncate">
              TIN {active.tin}
            </div>
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 mt-1.5 w-72 bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg z-40 py-1">
          <div className="px-3 py-1.5 text-[11px] font-semibold text-[#64748B] border-b border-[#E2E8F0]">
            Registered Companies
          </div>
          {companies.map((c) => {
            const isSelected = c.id === active?.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => handleSelect(c.id, c.name)}
                className="w-full px-3 py-2 text-left hover:bg-[#F1F5F9] flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#0F172A] truncate">{c.name}</div>
                  <div className="text-xs text-[#64748B] tabular-nums">
                    TIN {c.tin} · {c.city}
                  </div>
                </div>
                {isSelected && <Check className="w-4 h-4 text-[#1E5AA8] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
