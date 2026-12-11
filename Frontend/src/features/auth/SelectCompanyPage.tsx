import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, CheckCircle2, Plus } from 'lucide-react';
import { createCompany, listCompanies } from '../../api/companies';
import { useAuth } from '../../auth/AuthContext';
import { Skeleton } from '../../components/Skeleton';
import { ErrorBanner } from '../../components/ErrorBanner';

export function SelectCompanyPage() {
  const { companyId, setCompanyId, refreshMemberships } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', tin: '', city: '', baseCurrency: 'TZS' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  const { data: companies = [], isLoading, error, refetch } = useQuery({
    queryKey: ['companies'],
    queryFn: listCompanies,
  });

  const choose = (id: string) => {
    setCompanyId(id);
    navigate('/');
  };

  const handleCreate = async () => {
    setFormError(null);
    if (!form.name.trim()) {
      setFormError(new Error('Company name is required.'));
      return;
    }
    setSaving(true);
    try {
      const created = await createCompany({
        name: form.name.trim(),
        tin: form.tin.trim(),
        city: form.city.trim(),
        baseCurrency: form.baseCurrency.trim().toUpperCase() || 'TZS',
      });
      await queryClient.invalidateQueries({ queryKey: ['companies'] });
      setCreating(false);
      setForm({ name: '', tin: '', city: '', baseCurrency: 'TZS' });
      setCompanyId(created.id);
      // Memberships were fetched at login — the new company isn't in them yet,
      // so without this refresh the active role falls back to 'viewer' and the
      // certificates page renders read-only.
      await refreshMemberships();
      navigate('/setup/certificates');
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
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
        {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

        {!isLoading && !creating && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="mb-4 inline-flex items-center gap-2 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            <Plus className="w-4 h-4" />
            New Company
          </button>
        )}

        {creating && (
          <div className="card-surface p-5 mb-4">
            <h2 className="text-base font-semibold text-[#0F172A] mb-3">Create a new company</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-[#64748B] mb-1">Company name *</span>
                <input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full h-9 px-3 text-sm border border-[#CBD5E1] rounded-[6px]"
                  placeholder="Mlimani Construction Ltd"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#64748B] mb-1">TIN</span>
                <input
                  value={form.tin}
                  onChange={(e) => setForm((f) => ({ ...f, tin: e.target.value }))}
                  className="w-full h-9 px-3 text-sm border border-[#CBD5E1] rounded-[6px]"
                  placeholder="123-456-789"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#64748B] mb-1">City</span>
                <input
                  value={form.city}
                  onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                  className="w-full h-9 px-3 text-sm border border-[#CBD5E1] rounded-[6px]"
                  placeholder="Dar es Salaam"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#64748B] mb-1">Base currency</span>
                <input
                  value={form.baseCurrency}
                  onChange={(e) => setForm((f) => ({ ...f, baseCurrency: e.target.value }))}
                  className="w-full h-9 px-3 text-sm border border-[#CBD5E1] rounded-[6px]"
                  placeholder="TZS"
                />
              </label>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleCreate}
                className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
              >
                {saving ? 'Creating…' : 'Create company'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setCreating(false)}
                className="h-9 px-4 text-sm font-medium text-[#475569] hover:bg-[#F1F5F9] rounded-[6px]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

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
