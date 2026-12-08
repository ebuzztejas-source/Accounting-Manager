import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, CheckCircle2, Plus, Upload } from 'lucide-react';
import { createBankAccount, listBankAccounts, listReconciliations } from '../../api/banking';
import { useAuth } from '../../auth/AuthContext';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

const inputCls = 'w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none';

export function BankAccountsPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [currency, setCurrency] = useState('TZS');
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createBankAccount({
        bankName: bankName.trim(),
        accountName: accountName.trim(),
        accountNumber: accountNumber.trim() || undefined,
        currency,
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      setDrawerOpen(false);
      setBankName('');
      setAccountName('');
      setAccountNumber('');
      setCurrency('TZS');
      pushToast({ title: 'Account added', message: `${created.name} is ready for transfers and imports.`, variant: 'success' });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to create account.');
    },
  });

  const { data: accounts = [], isLoading, error, refetch } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const { data: recons = [] } = useQuery({
    queryKey: ['reconciliations', companyId],
    queryFn: () => listReconciliations(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  return (
    <div>
      <PageHeader
        title="Bank & Cash Accounts"
        subtitle="Monitor ledger vs bank statement balances and start reconciliations"
        secondaryActions={
          <div className="flex items-center gap-2">
            {can('manage_settings') && (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                New Account
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/banking/transfers')}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <ArrowLeftRight className="w-4 h-4" />
              Transfers
            </button>
          </div>
        }
        primaryAction={
          can('reconcile_bank') ? (
            <button
              type="button"
              onClick={() => navigate('/banking/import')}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Upload className="w-4 h-4" />
              Import Statement
            </button>
          ) : undefined
        }
      />

      {error ? (
        <ErrorBanner error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-44 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {accounts.map((b) => {
            const activeSession = recons.find((r) => r.bankAccountId === b.id && r.status === 'in_progress');
            return (
              <div key={b.id} className="card-surface p-5 flex flex-col justify-between">
                <div>
                  <div className="text-xs text-[#64748B]">{b.bankName}</div>
                  <h2 className="text-base font-semibold text-[#0F172A] mt-0.5">{b.name}</h2>
                  <div className="text-xs font-mono text-[#64748B] mt-0.5">A/C {b.accountNumber}</div>

                  <div className="mt-4 space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Ledger Balance</span>
                      <span className="font-semibold tabular-nums">{formatTZS(b.ledgerBalance, b.currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Statement Balance</span>
                      <span className="tabular-nums text-[#0F172A]">{formatTZS(b.statementBalance, b.currency)}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                  <span className="text-xs text-[#64748B]">
                    Last reconciled: {b.lastReconciledDate ? formatDate(b.lastReconciledDate) : 'Never'}
                  </span>
                  {can('reconcile_bank') && (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(activeSession ? `/banking/reconcile/${activeSession.id}` : '/banking/import')
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {activeSession ? 'Reconcile' : 'Import statement'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Bank / Cash Account"
        subtitle="Adds a ledger-linked account for transfers, imports and reconciliation"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            if (!bankName.trim() || !accountName.trim()) {
              setFormError('Bank name and account name are required.');
              return;
            }
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          {formError && (
            <div className="text-sm text-[#B91C1C] bg-red-50 border border-red-200 rounded-[6px] px-3 py-2">
              {formError}
            </div>
          )}
          <div>
            <label htmlFor="ba-bank" className="block text-xs font-medium text-[#0F172A] mb-1">
              Bank / Institution <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="ba-bank"
              type="text"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="e.g. CRDB Bank, NMB, Petty Cash"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="ba-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Account Name <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="ba-name"
              type="text"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="e.g. Current Account, Petty Cash Float"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="ba-number" className="block text-xs font-medium text-[#0F172A] mb-1">Account Number</label>
            <input
              id="ba-number"
              type="text"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="ba-currency" className="block text-xs font-medium text-[#0F172A] mb-1">Currency</label>
            <select
              id="ba-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className={inputCls}
            >
              <option value="TZS">TZS — Tanzanian Shilling</option>
              <option value="USD">USD — US Dollar</option>
              <option value="KES">KES — Kenyan Shilling</option>
              <option value="EUR">EUR — Euro</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <button type="button" onClick={() => setDrawerOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              {createMutation.isPending ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
