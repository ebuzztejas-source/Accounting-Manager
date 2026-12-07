import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, CheckCircle2, Upload } from 'lucide-react';
import { listBankAccounts, listReconciliations } from '../../api/banking';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { formatDate } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

export function BankAccountsPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();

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
          <button
            type="button"
            onClick={() => navigate('/banking/transfers')}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            <ArrowLeftRight className="w-4 h-4" />
            Transfers
          </button>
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
    </div>
  );
}
