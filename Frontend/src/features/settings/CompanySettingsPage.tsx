import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Save, Upload } from 'lucide-react';
import {
  getActiveCompany,
  updateCompanySettings,
  uploadCompanyImage,
  validateCompanyImage,
  type CompanyImageKind,
} from '../../api/companies';
import type { Company } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { TableSkeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { useCompanyImage } from '../../hooks/useCompanyImage';

export function CompanySettingsPage() {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const { data: company, isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'company'],
    queryFn: () => getActiveCompany(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const [form, setForm] = useState<Partial<Company>>({});
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [letterheadFile, setLetterheadFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<Partial<Record<CompanyImageKind, number>>>({});
  const storedLogoUrl = useCompanyImage('logo');
  const storedLetterheadUrl = useCompanyImage('letterhead');

  useEffect(() => {
    if (company) {
      setForm({
        name: company.name,
        tin: company.tin,
        vrn: company.vrn,
        address: company.address,
        city: company.city,
        phone: company.phone,
        email: company.email,
        baseCurrency: company.baseCurrency,
        defaultVatRate: company.defaultVatRate,
        periodLockDate: company.periodLockDate ?? '',
        logoDataUrl: company.logoDataUrl ?? '',
        letterheadDataUrl: company.letterheadDataUrl ?? '',
      });
    }
  }, [company]);

  const saveMutation = useMutation({
    mutationFn: async (patch: Partial<Company> & { lockReason?: string | null }) => {
      const cid = companyId || 'comp-mlima';
      if (logoFile) {
        setUploadProgress((p) => ({ ...p, logo: 0 }));
        await uploadCompanyImage(cid, 'logo', logoFile, (pct) =>
          setUploadProgress((p) => ({ ...p, logo: pct }))
        );
      }
      if (letterheadFile) {
        setUploadProgress((p) => ({ ...p, letterhead: 0 }));
        await uploadCompanyImage(cid, 'letterhead', letterheadFile, (pct) =>
          setUploadProgress((p) => ({ ...p, letterhead: pct }))
        );
      }
      setUploadProgress({});
      return updateCompanySettings(cid, patch);
    },
    onSuccess: (updated) => {
      setLogoFile(null);
      setLetterheadFile(null);
      qc.invalidateQueries({ queryKey: [companyId, 'company'] });
      qc.invalidateQueries({ queryKey: ['companies'] });
      qc.invalidateQueries({ queryKey: ['company-image'] });
      setLockConfirmOpen(false);
      pushToast({
        title: 'Company settings saved',
        message: `${updated.name} profile updated.`,
        variant: 'success',
      });
    },
    onError: (err) => {
      setLockConfirmOpen(false);
      pushToast({
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Unable to save company settings',
        variant: 'error',
      });
    },
  });

  const handleImageUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'logoDataUrl' | 'letterheadDataUrl'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const kind: CompanyImageKind = field === 'logoDataUrl' ? 'logo' : 'letterhead';
    const invalid = validateCompanyImage(kind, file);
    if (invalid) {
      pushToast({ title: `${kind === 'logo' ? 'Logo' : 'Letterhead'} rejected`, message: invalid, variant: 'error' });
      return;
    }
    const preview = URL.createObjectURL(file);
    setForm((prev) => ({ ...prev, [field]: preview }));
    if (kind === 'logo') setLogoFile(file);
    else setLetterheadFile(file);
  };

  const canManage = can('manage_settings');
  const canLock = can('lock_period');

  const nextLock = form.periodLockDate ? form.periodLockDate : null;
  const prevLock = company?.periodLockDate ?? null;
  const lockChanged = nextLock !== prevLock;
  const movingBackward = Boolean(nextLock && prevLock && nextLock < prevLock);
  const reasonRequired = movingBackward;

  const buildPatch = () => ({
    name: form.name,
    tin: form.tin,
    vrn: form.vrn,
    address: form.address,
    city: form.city,
    phone: form.phone,
    email: form.email,
    baseCurrency: form.baseCurrency,
    defaultVatRate: form.defaultVatRate,
    logoDataUrl: form.logoDataUrl,
    letterheadDataUrl: form.letterheadDataUrl,
  });

  const handleSave = () => {
    if (lockChanged) {
      if (reasonRequired && !lockReason.trim()) {
        pushToast({
          title: 'Reason required',
          message: 'Moving the lock date backwards requires a reason.',
          variant: 'error',
        });
        return;
      }
      setLockConfirmOpen(true);
      return;
    }
    saveMutation.mutate(buildPatch());
  };

  if (isLoading) return <TableSkeleton rows={6} cols={2} />;
  if (error || !company) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  return (
    <div>
      <PageHeader
        title="Company Settings"
        subtitle="TRA registration details, branding letterhead, default VAT, and period lock date"
        primaryAction={
          canManage ? (
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saveMutation.isPending ? 'Saving...' : 'Save Settings'}</span>
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          {/* Registration & Contact */}
          <section className="card-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A] border-b border-[#E2E8F0] pb-2">
              Legal & TRA Registration Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="comp-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Company Legal Name
                </label>
                <input
                  id="comp-name"
                  type="text"
                  disabled={!canManage}
                  value={form.name ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-tin" className="block text-xs font-medium text-[#0F172A] mb-1">
                  TRA TIN Number
                </label>
                <input
                  id="comp-tin"
                  type="text"
                  disabled={!canManage}
                  value={form.tin ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, tin: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm tabular-nums border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-vrn" className="block text-xs font-medium text-[#0F172A] mb-1">
                  VAT Registration Number (VRN)
                </label>
                <input
                  id="comp-vrn"
                  type="text"
                  disabled={!canManage}
                  value={form.vrn ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, vrn: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-phone" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Phone
                </label>
                <input
                  id="comp-phone"
                  type="text"
                  disabled={!canManage}
                  value={form.phone ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-email" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Email
                </label>
                <input
                  id="comp-email"
                  type="email"
                  disabled={!canManage}
                  value={form.email ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-address" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Street / Plot Address
                </label>
                <input
                  id="comp-address"
                  type="text"
                  disabled={!canManage}
                  value={form.address ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="comp-city" className="block text-xs font-medium text-[#0F172A] mb-1">
                  City / Region
                </label>
                <input
                  id="comp-city"
                  type="text"
                  disabled={!canManage}
                  value={form.city ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
                />
              </div>
            </div>
          </section>

          {/* Logo & Letterhead */}
          <section className="card-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A] border-b border-[#E2E8F0] pb-2">
              Logo & Printable Letterhead
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="text-xs font-medium text-[#0F172A] mb-1.5">Company Logo</div>
                <div className="border border-dashed border-[#CBD5E1] rounded-[6px] p-4 bg-slate-50/70 flex flex-col items-center justify-center min-h-[120px]">
                  {form.logoDataUrl || storedLogoUrl ? (
                    <img
                      src={form.logoDataUrl || storedLogoUrl || ''}
                      alt="Company logo preview"
                      className="max-h-16 object-contain mb-2"
                    />
                  ) : (
                    <div className="text-xs text-[#64748B] mb-2">No custom logo uploaded</div>
                  )}
                  {canManage && (
                    <>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] rounded-[6px] cursor-pointer hover:bg-slate-50">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Logo</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          onChange={(e) => handleImageUpload(e, 'logoDataUrl')}
                          className="sr-only"
                        />
                      </label>
                      {uploadProgress.logo !== undefined && uploadProgress.logo < 100 && (
                        <div className="text-[11px] text-[#1E5AA8] mt-1">Uploading logo… {uploadProgress.logo}%</div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-[#0F172A] mb-1.5">Letterhead Header Banner</div>
                <div className="border border-dashed border-[#CBD5E1] rounded-[6px] p-4 bg-slate-50/70 flex flex-col items-center justify-center min-h-[120px]">
                  {form.letterheadDataUrl || storedLetterheadUrl ? (
                    <img
                      src={form.letterheadDataUrl || storedLetterheadUrl || ''}
                      alt="Letterhead preview"
                      className="max-h-16 object-contain mb-2"
                    />
                  ) : (
                    <div className="text-xs text-[#64748B] mb-2">Using standard clean text letterhead</div>
                  )}
                  {canManage && (
                    <>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1E5AA8] bg-white border border-[#E2E8F0] rounded-[6px] cursor-pointer hover:bg-slate-50">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Letterhead</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,application/pdf"
                          onChange={(e) => handleImageUpload(e, 'letterheadDataUrl')}
                          className="sr-only"
                        />
                      </label>
                      {uploadProgress.letterhead !== undefined && uploadProgress.letterhead < 100 && (
                        <div className="text-[11px] text-[#1E5AA8] mt-1">Uploading letterhead… {uploadProgress.letterhead}%</div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Accounting Defaults & Period Lock */}
        <div className="space-y-5">
          <section className="card-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A] border-b border-[#E2E8F0] pb-2">
              Currency & Tax Defaults
            </h2>
            <div>
              <label htmlFor="base-curr" className="block text-xs font-medium text-[#0F172A] mb-1">
                Base Reporting Currency
              </label>
              <select
                id="base-curr"
                disabled={!canManage}
                value={form.baseCurrency ?? 'TZS'}
                onChange={(e) => setForm((p) => ({ ...p, baseCurrency: e.target.value }))}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
              >
                <option value="TZS">TZS — Tanzanian Shilling</option>
                <option value="USD">USD — US Dollar</option>
              </select>
            </div>
            <div>
              <label htmlFor="default-vat" className="block text-xs font-medium text-[#0F172A] mb-1">
                Default VAT Rate (%)
              </label>
              <select
                id="default-vat"
                disabled={!canManage}
                value={form.defaultVatRate ?? '18'}
                onChange={(e) => setForm((p) => ({ ...p, defaultVatRate: e.target.value }))}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] disabled:bg-slate-50"
              >
                <option value="18">18% — Standard Tanzania VAT</option>
                <option value="0">0% — Zero Rated / Exempt</option>
              </select>
            </div>
          </section>

          <section className="card-surface p-5 space-y-3 border-amber-200">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <Lock className="w-4 h-4 text-[#B45309]" />
              <h2>Period Lock Date</h2>
            </div>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Prevent creating, editing, posting, or voiding transactions dated on or before the lock date. Typically set after monthly TRA VAT filing or external audit.
            </p>
            <DatePicker
              id="period-lock-date"
              label="Lock Transactions Up To"
              disabled={!canLock}
              value={form.periodLockDate ?? ''}
              onChange={(val) => setForm((p) => ({ ...p, periodLockDate: val }))}
            />
            {lockChanged && reasonRequired && (
              <div>
                <label htmlFor="lock-reason" className="block text-xs font-medium text-[#0F172A] mb-1">
                  Reason for moving lock date backwards *
                </label>
                <input
                  id="lock-reason"
                  type="text"
                  value={lockReason}
                  onChange={(e) => setLockReason(e.target.value)}
                  placeholder="e.g. Correction for April VAT filing error"
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
            )}
            {!canLock && (
              <p className="text-[11px] text-[#B45309]">
                Only Owner or Senior Accountant can modify the period lock date.
              </p>
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={lockConfirmOpen}
        title="Confirm Period Lock Date Change"
        description={`You are about to change the period lock date from ${company.periodLockDate || 'Unlocked'} to ${form.periodLockDate || 'Unlocked'}. All users will be blocked from posting or modifying entries on or before a locked date.`}
        confirmLabel="Update Lock Date"
        tone="warning"
        loading={saveMutation.isPending}
        onCancel={() => setLockConfirmOpen(false)}
        onConfirm={() => {
          if (reasonRequired && !lockReason.trim()) {
            pushToast({
              title: 'Reason required',
              message: 'Moving the lock date backwards requires a reason.',
              variant: 'error',
            });
            return;
          }
          saveMutation.mutate({
            ...buildPatch(),
            periodLockDate: nextLock,
            ...(lockChanged ? { lockReason: lockReason.trim() || null } : {}),
          });
        }}
      />
    </div>
  );
}
