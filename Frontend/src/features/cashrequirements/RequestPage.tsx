import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import {
  getRequestContext,
  submitPublicRequirement,
} from '../../api/publicRequests';
import type { CashRequirement } from '../../api/types';

const inputClass =
  'w-full h-12 px-3 text-base border border-[#E2E8F0] rounded-[8px] bg-white focus:outline-none focus:ring-2 focus:ring-[#1E5AA8]/30 focus:border-[#1E5AA8]';
const labelClass = 'block text-sm font-medium text-[#0F172A] mb-1';

export function RequestPage() {
  const [params] = useSearchParams();
  const token = params.get('t') ?? '';

  const contextQuery = useQuery({
    queryKey: ['public-request-context', token],
    queryFn: () => getRequestContext(token),
    enabled: token.length > 0,
    retry: false,
  });

  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState('');
  const [requesterName, setRequesterName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CashRequirement | null>(null);

  const context = contextQuery.data;
  const sites = useMemo(
    () => (context?.sites ?? []).filter((s) => !projectId || s.projectId === projectId),
    [context, projectId],
  );

  const amountNumber = Number(amount.replace(/[^0-9.]/g, ''));
  const canSubmit =
    !submitting &&
    Number.isFinite(amountNumber) &&
    amountNumber > 0 &&
    purpose.trim().length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submitPublicRequirement(token, {
        amount: amountNumber,
        purpose: purpose.trim(),
        requesterName: requesterName.trim() || undefined,
        projectId: projectId || undefined,
        siteId: siteId || undefined,
      });
      setDone(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Something went wrong — please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex items-start justify-center px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-[12px] border border-[#E2E8F0] shadow-sm p-6">
        {!token ? (
          <div className="text-center py-10">
            <h1 className="text-lg font-semibold text-[#0F172A]">Invalid link</h1>
            <p className="text-sm text-[#64748B] mt-2">
              This request link is missing its code. Please use the link shared in your
              WhatsApp group.
            </p>
          </div>
        ) : contextQuery.isLoading ? (
          <div className="text-center py-10 text-sm text-[#64748B]">Loading…</div>
        ) : contextQuery.isError || !context ? (
          <div className="text-center py-10">
            <h1 className="text-lg font-semibold text-[#0F172A]">Link not found</h1>
            <p className="text-sm text-[#64748B] mt-2">
              This request link is not valid or has been replaced. Ask your supervisor
              for the current link.
            </p>
          </div>
        ) : done ? (
          <div className="text-center py-8">
            <CheckCircle2 className="w-14 h-14 text-[#15803D] mx-auto" />
            <h1 className="text-xl font-semibold text-[#0F172A] mt-4">
              Request sent
            </h1>
            <p className="text-sm text-[#475569] mt-2">
              {done.requirementNo} — TZS{' '}
              {Number(done.amount).toLocaleString()} for {done.purpose}
            </p>
            <p className="text-sm text-[#64748B] mt-4">
              The manager has been notified and will approve it shortly.
            </p>
            <button
              type="button"
              onClick={() => {
                setDone(null);
                setAmount('');
                setPurpose('');
                setRequesterName('');
                setProjectId('');
                setSiteId('');
              }}
              className="mt-6 h-11 px-6 text-sm font-medium text-[#1E5AA8] border border-[#BFDBFE] rounded-[8px] hover:bg-blue-50"
            >
              Send another request
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <h1 className="text-xl font-semibold text-[#0F172A]">
              Cash request — {context.companyName}
            </h1>
            <p className="text-sm text-[#64748B] mt-1 mb-6">
              Fill this in and send. Your manager will be notified to approve it.
            </p>

            <div className="space-y-4">
              <div>
                <label htmlFor="req-name" className={labelClass}>
                  Your name <span className="text-[#64748B] font-normal">(optional)</span>
                </label>
                <input
                  id="req-name"
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Juma"
                  value={requesterName}
                  onChange={(e) => setRequesterName(e.target.value)}
                  maxLength={120}
                />
              </div>

              <div>
                <label htmlFor="req-amount" className={labelClass}>
                  Amount (TZS) <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  id="req-amount"
                  type="text"
                  inputMode="decimal"
                  className={inputClass}
                  placeholder="e.g. 50000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </div>

              <div>
                <label htmlFor="req-purpose" className={labelClass}>
                  What is it for? <span className="text-[#B91C1C]">*</span>
                </label>
                <textarea
                  id="req-purpose"
                  className={`${inputClass} h-auto py-3 resize-none`}
                  rows={3}
                  placeholder="e.g. Cement for site foundation"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  maxLength={500}
                  required
                />
              </div>

              {context.projects.length > 0 && (
                <div>
                  <label htmlFor="req-project" className={labelClass}>
                    Project <span className="text-[#64748B] font-normal">(optional)</span>
                  </label>
                  <select
                    id="req-project"
                    className={inputClass}
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      setSiteId('');
                    }}
                  >
                    <option value="">— None —</option>
                    {context.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {sites.length > 0 && (
                <div>
                  <label htmlFor="req-site" className={labelClass}>
                    Site <span className="text-[#64748B] font-normal">(optional)</span>
                  </label>
                  <select
                    id="req-site"
                    className={inputClass}
                    value={siteId}
                    onChange={(e) => setSiteId(e.target.value)}
                  >
                    <option value="">— None —</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {error && (
              <p className="mt-4 text-sm text-[#B91C1C] bg-red-50 border border-red-200 rounded-[6px] px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              className="mt-6 w-full h-12 text-base font-semibold text-white bg-[#1E5AA8] hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-[8px]"
            >
              {submitting ? 'Sending…' : 'Send request'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
