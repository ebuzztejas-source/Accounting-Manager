import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, CheckCircle2 } from 'lucide-react';
import { listCompanies } from '../../api/companies';
import { useAuth } from '../../auth/AuthContext';
import { Skeleton } from '../../components/Skeleton';
import { ErrorBanner } from '../../components/ErrorBanner';

export function SelectCompanyPage() {
  const { companyId, setCompanyId } = useAuth();
  const navigate = useNavigate();

  const { data: companies = [], isLoading, error, refetch } = useQuery({
    queryKey: ['companies'],
    queryFn: listCompanies,
  });

  const choose = (id: string) => {
    setCompanyId(id);
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl">
        <div className="mb-6">
          <h1 className="text-xl font-semibold text-[#0F172A]">Select Company Ledger</h1>
          <p className="text-sm text-[#64748B] mt-1">
            Choose a Tanzanian construction entity to open its books, projects, and TRA tax filings.
          </p>
        </div>

        {error && <ErrorBanner error={error} onRetry={() => refetch()} className="mb-4" />}

        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {companies.map((c) => {
              const selected = c.id === companyId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => choose(c.id)}
                  className={`card-surface p-5 text-left transition-colors hover:border-[#1E5AA8] flex flex-col justify-between ${
                    selected ? 'border-[#1E5AA8] ring-1 ring-[#1E5AA8]' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-9 h-9 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center">
                        <Building2 className="w-5 h-5" />
                      </div>
                      {selected && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Last opened
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-semibold text-[#0F172A] mt-3">{c.name}</h2>
                    <div className="text-xs text-[#64748B] mt-1 tabular-nums">
                      TIN {c.tin} · VRN {c.vrn}
                    </div>
                    <div className="text-xs text-[#64748B] mt-1">{c.city} · {c.baseCurrency}</div>
                  </div>
                  <div className="mt-5 pt-3 border-t border-[#E2E8F0] flex items-center justify-between text-xs font-medium text-[#1E5AA8]">
                    <span>Open company books</span>
                    <ArrowRight className="w-4 h-4" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
