import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { getActiveCompany, updateCompanySettings } from '../../api/companies';
import type { NumberingSettings } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { TableSkeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';

export function NumberingSettingsPage() {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canManage = can('manage_settings');

  const { data: company, isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'company'],
    queryFn: () => getActiveCompany(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const [form, setForm] = useState<NumberingSettings | null>(null);

  useEffect(() => {
    if (company) {
      setForm({ ...company.numbering });
    }
  }, [company]);

  const saveMutation = useMutation({
    mutationFn: (numbering: NumberingSettings) =>
      updateCompanySettings(companyId || 'comp-mlima', { numbering }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [companyId, 'company'] });
      pushToast({ title: 'Numbering & terms saved', variant: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Save failed', message: err instanceof Error ? err.message : 'Unable to update settings', variant: 'error' });
    },
  });

  if (isLoading || !form) return <TableSkeleton rows={6} cols={2} />;
  if (error) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  const sequenceRows: Array<{
    label: string;
    prefixKey: keyof NumberingSettings;
    nextKey: keyof NumberingSettings;
  }> = [
    { label: 'Sales Quotations', prefixKey: 'quotationPrefix', nextKey: 'quotationNext' },
    { label: 'Sales Invoices', prefixKey: 'invoicePrefix', nextKey: 'invoiceNext' },
    { label: 'Supplier Bills', prefixKey: 'billPrefix', nextKey: 'billNext' },
    { label: 'Site Expenses', prefixKey: 'expensePrefix', nextKey: 'expenseNext' },
    { label: 'Cash Vouchers', prefixKey: 'voucherPrefix', nextKey: 'voucherNext' },
    { label: 'Journal Entries', prefixKey: 'journalPrefix', nextKey: 'journalNext' },
    { label: 'Payments', prefixKey: 'paymentPrefix', nextKey: 'paymentNext' },
  ];

  return (
    <div>
      <PageHeader
        title="Numbering & Document Terms"
        subtitle="Configure automatic document sequences, receipt threshold rules, and standard payment terms"
        primaryAction={
          canManage ? (
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate(form)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saveMutation.isPending ? 'Saving...' : 'Save Numbering'}</span>
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="card-surface p-5">
          <h2 className="text-sm font-semibold text-[#0F172A] border-b border-[#E2E8F0] pb-2 mb-4">
            Document Prefix & Next Sequence
          </h2>
          <div className="space-y-3">
            {sequenceRows.map((row) => (
              <div key={row.prefixKey} className="grid grid-cols-12 gap-3 items-center">
                <div className="col-span-5 text-sm text-[#0F172A] font-medium">{row.label}</div>
                <div className="col-span-4">
                  <input
                    type="text"
                    disabled={!canManage}
                    aria-label={`${row.label} prefix`}
                    value={String(form[row.prefixKey])}
                    onChange={(e) =>
                      setForm((prev) =>
                        prev ? { ...prev, [row.prefixKey]: e.target.value } : prev
                      )
                    }
                    className="w-full h-9 px-2.5 text-sm font-mono border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                  />
                </div>
                <div className="col-span-3">
                  <input
                    type="number"
                    min={1}
                    disabled={!canManage}
                    aria-label={`${row.label} next number`}
                    value={Number(form[row.nextKey])}
                    onChange={(e) =>
                      setForm((prev) =>
                        prev ? { ...prev, [row.nextKey]: Number(e.target.value) || 1 } : prev
                      )
                    }
                    className="w-full h-9 px-2.5 text-sm text-right tabular-nums border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card-surface p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[#0F172A] border-b border-[#E2E8F0] pb-2">
            Controls & Default Terms
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pay-terms-days" className="block text-xs font-medium text-[#0F172A] mb-1">
                Default Payment Terms (Days)
              </label>
              <input
                id="pay-terms-days"
                type="number"
                min={0}
                disabled={!canManage}
                value={form.defaultPaymentTermsDays}
                onChange={(e) =>
                  setForm((prev) =>
                    prev ? { ...prev, defaultPaymentTermsDays: Number(e.target.value) || 0 } : prev
                  )
                }
                className="w-full h-9 px-2.5 text-sm text-right tabular-nums border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
              />
            </div>
            <div>
              <label htmlFor="receipt-threshold" className="block text-xs font-medium text-[#0F172A] mb-1">
                Require EFD Receipt Above (TZS)
              </label>
              <MoneyInput
                id="receipt-threshold"
                disabled={!canManage}
                value={form.requireReceiptAboveAmount}
                onChange={(val) =>
                  setForm((prev) =>
                    prev ? { ...prev, requireReceiptAboveAmount: val } : prev
                  )
                }
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-terms-text" className="block text-xs font-medium text-[#0F172A] mb-1">
              Default Invoice Terms & Bank Remittance Instructions
            </label>
            <textarea
              id="inv-terms-text"
              rows={3}
              disabled={!canManage}
              value={form.invoiceTermsText}
              onChange={(e) =>
                setForm((prev) => (prev ? { ...prev, invoiceTermsText: e.target.value } : prev))
              }
              className="w-full p-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label htmlFor="quote-terms-text" className="block text-xs font-medium text-[#0F172A] mb-1">
              Default Quotation Terms
            </label>
            <textarea
              id="quote-terms-text"
              rows={3}
              disabled={!canManage}
              value={form.quotationTermsText}
              onChange={(e) =>
                setForm((prev) => (prev ? { ...prev, quotationTermsText: e.target.value } : prev))
              }
              className="w-full p-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
