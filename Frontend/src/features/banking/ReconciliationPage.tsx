import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Link2, Plus, Printer } from 'lucide-react';
import {
  addBankAdjustment,
  completeReconciliation,
  getReconciliation,
  listReconciliations,
  matchReconciliationLines,
  unmatchReconciliationItem,
} from '../../api/banking';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { formatDate } from '../../lib/dates';
import { addMoney, cmpMoney, formatTZS, isZeroMoney, subMoney, sumMoney } from '../../lib/money';

export function ReconciliationPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const [selectedStatementId, setSelectedStatementId] = useState<string | null>(null);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string | null>(null);
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjDesc, setAdjDesc] = useState('CRDB Monthly Bank Charges');
  const [adjAmount, setAdjAmount] = useState('-85000.00');
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const { data: session, isLoading, error, refetch } = useQuery({
    queryKey: ['reconciliation', id],
    queryFn: () => getReconciliation(id ?? ''),
    enabled: !!id,
  });

  const { data: history = [] } = useQuery({
    queryKey: ['reconciliations', companyId],
    queryFn: () => listReconciliations(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const clearedSum = useMemo(() => {
    if (!session) return '0.00';
    return sumMoney(session.statementLines.filter((l) => l.cleared).map((l) => l.amount));
  }, [session]);

  const computedClearedBalance = useMemo(() => {
    if (!session) return '0.00';
    return addMoney(session.openingClearedBalance, clearedSum);
  }, [session, clearedSum]);

  const computedDifference = useMemo(() => {
    if (!session) return '0.00';
    return subMoney(session.statementEndingBalance, computedClearedBalance);
  }, [session, computedClearedBalance]);

  // Real backend returns the authoritative cleared balance + difference in the
  // reconciliation summary — display those, never recompute in the browser.
  const clearedBalance = session?.apiClearedBalance ?? computedClearedBalance;
  const difference = session?.apiDifference ?? computedDifference;

  const isBalanced = session?.apiDifference !== undefined
    ? session.apiDifference === '0.00'
    : isZeroMoney(difference);

  const handleMatchSelected = async () => {
    if (!session || !selectedStatementId || !selectedLedgerId) return;
    setBusy(true);
    setActionError(null);
    try {
      await matchReconciliationLines(session.id, selectedStatementId, selectedLedgerId);
      setSelectedStatementId(null);
      setSelectedLedgerId(null);
      await qc.invalidateQueries({ queryKey: ['reconciliation', id] });
      pushToast({ title: 'Transactions matched', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSuggestedMatch = async (statementLineId: string, amount: string) => {
    if (!session) return;
    const candidate = session.ledgerTransactions.find((lt) => !lt.cleared && cmpMoney(lt.amount, amount) === 0);
    if (!candidate) return;
    setBusy(true);
    setActionError(null);
    try {
      await matchReconciliationLines(session.id, statementLineId, candidate.id);
      await qc.invalidateQueries({ queryKey: ['reconciliation', id] });
      pushToast({ title: 'Suggested match applied', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleAddAdjustment = async () => {
    if (!session) return;
    setBusy(true);
    setActionError(null);
    try {
      await addBankAdjustment(session.id, selectedStatementId ?? '', adjDesc, adjAmount);
      setAdjOpen(false);
      setSelectedStatementId(null);
      await qc.invalidateQueries({ queryKey: ['reconciliation', id] });
      pushToast({ title: 'Bank charge adjustment recorded', variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleUnmatch = async (reconItemId: string) => {
    if (!session || !reconItemId) return;
    setBusy(true);
    setActionError(null);
    try {
      await unmatchReconciliationItem(session.id, reconItemId);
      await qc.invalidateQueries({ queryKey: ['reconciliation', id] });
      pushToast({ title: 'Match removed', variant: 'info' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async () => {
    if (!session) return;
    setBusy(true);
    setActionError(null);
    try {
      await completeReconciliation(session.id);
      await qc.invalidateQueries({ queryKey: ['reconciliation', id] });
      await qc.invalidateQueries({ queryKey: ['reconciliations'] });
      await qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      setConfirmComplete(false);
      pushToast({ title: 'Reconciliation completed', message: session.bankAccountName, variant: 'success' });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !session) return <ErrorBanner error={error ?? new Error('Session not found')} onRetry={() => refetch()} />;

  const unclearedStatement = session.statementLines.filter((s) => !s.cleared);
  const unclearedLedger = session.ledgerTransactions.filter((l) => !l.cleared);
  const matchedLedger = session.ledgerTransactions.filter((l) => l.cleared && l.reconItemId);

  return (
    <div className="print-container">
      <UnsavedChangesGuard isDirty={session.status === 'in_progress'} />
      <PrintLetterhead documentTitle={`BANK RECONCILIATION REPORT — ${session.bankAccountName}`} />
      <PageHeader
        title={`Bank Reconciliation — ${session.bankAccountName}`}
        subtitle={`Statement date ${formatDate(session.statementDate)}`}
        backTo="/banking/accounts"
        backLabel="Back to Bank Accounts"
        secondaryActions={
          <>
            <StatusChip status={session.status} />
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Printer className="w-4 h-4" />
              Print Report
            </button>
            {session.status === 'in_progress' && can('reconcile_bank') && (
              <button
                type="button"
                onClick={() => {
                  const st = session.statementLines.find((s) => s.id === selectedStatementId);
                  if (st) {
                    setAdjDesc(st.description);
                    setAdjAmount(st.amount);
                  }
                  setAdjOpen(true);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                Add Adjustment
              </button>
            )}
          </>
        }
        primaryAction={
          session.status === 'in_progress' && can('reconcile_bank') ? (
            <button
              type="button"
              disabled={!isBalanced || busy}
              onClick={() => setConfirmComplete(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#15803D] hover:bg-green-800 rounded-[6px] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              Complete Reconciliation
            </button>
          ) : undefined
        }
      />

      {actionError ? <ErrorBanner error={actionError} className="mb-4" /> : null}

      {/* Header balance summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <div className="card-surface p-4">
          <div className="text-xs font-medium text-[#64748B]">Statement Ending Balance</div>
          <div className="text-xl font-semibold tabular-nums text-[#0F172A] mt-1">
            {formatTZS(session.statementEndingBalance)}
          </div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs font-medium text-[#64748B]">Cleared Ledger Balance</div>
          <div className="text-xl font-semibold tabular-nums text-[#0F172A] mt-1">
            {formatTZS(clearedBalance)}
          </div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs font-medium text-[#64748B]">Difference to Reconcile</div>
          <div
            className={`text-2xl font-bold tabular-nums mt-1 ${
              isBalanced ? 'text-[#15803D]' : 'text-[#B45309]'
            }`}
          >
            {formatTZS(difference)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-0.5">
            {isBalanced ? 'Ready to complete (0.00 difference)' : 'Match lines or add bank charge adjustment'}
          </div>
        </div>
      </div>

      {session.status === 'in_progress' && (
        <>
          <div className="flex items-center justify-between mb-3 no-print">
            <div className="text-xs text-[#64748B]">
              Select one statement line on the left and one ledger transaction on the right, then click Match Selected.
            </div>
            <button
              type="button"
              disabled={!selectedStatementId || !selectedLedgerId || busy}
              onClick={handleMatchSelected}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-40"
            >
              <Link2 className="w-4 h-4" />
              Match Selected
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
            {/* Left pane: Bank statement lines */}
            <div className="card-surface overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] flex justify-between items-center">
                <h2 className="text-sm font-semibold text-[#0F172A]">Bank Statement Lines</h2>
                <span className="text-xs text-[#64748B] tabular-nums">{unclearedStatement.length} unmatched</span>
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {unclearedStatement.length === 0 ? (
                  <div className="p-6 text-sm text-[#64748B]">All imported statement lines are cleared.</div>
                ) : (
                  unclearedStatement.map((line) => {
                    const isSelected = selectedStatementId === line.id;
                    const hasSuggestion = (line.confidence ?? 0) >= 85;
                    return (
                      <div
                        key={line.id}
                        onClick={() => setSelectedStatementId(isSelected ? null : line.id)}
                        className={`px-4 py-2.5 cursor-pointer flex items-center justify-between gap-3 transition-colors ${
                          isSelected
                            ? 'bg-blue-50 ring-1 ring-inset ring-[#1E5AA8]'
                            : hasSuggestion
                              ? 'bg-teal-50/40 hover:bg-[#F1F5F9]'
                              : 'hover:bg-[#F1F5F9]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-[#64748B]">{formatDate(line.date)}</span>
                            <span className="text-xs font-mono text-[#64748B]">{line.reference}</span>
                            {hasSuggestion && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#DCFCE7] text-[#15803D] rounded">
                                {line.confidence}% suggested
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-medium text-[#0F172A] truncate mt-0.5">{line.description}</div>
                          {hasSuggestion && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickSuggestedMatch(line.id, line.amount);
                              }}
                              className="text-xs font-medium text-[#0E9F8E] hover:underline mt-0.5"
                            >
                              Accept suggested match
                            </button>
                          )}
                        </div>
                        <MoneyCell amount={line.amount} emphasizeNegative className="font-semibold text-sm shrink-0" />
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right pane: Ledger transactions */}
            <div className="card-surface overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] flex justify-between items-center">
                <h2 className="text-sm font-semibold text-[#0F172A]">Ledger Transactions</h2>
                <span className="text-xs text-[#64748B] tabular-nums">{unclearedLedger.length} unmatched</span>
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {unclearedLedger.length === 0 ? (
                  <div className="p-6 text-sm text-[#64748B]">All ledger transactions are cleared.</div>
                ) : (
                  unclearedLedger.map((tx) => {
                    const isSelected = selectedLedgerId === tx.id;
                    return (
                      <div
                        key={tx.id}
                        onClick={() => setSelectedLedgerId(isSelected ? null : tx.id)}
                        className={`px-4 py-2.5 cursor-pointer flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-blue-50 ring-1 ring-inset ring-[#1E5AA8]' : 'hover:bg-[#F1F5F9]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-[#64748B]">{formatDate(tx.date)}</span>
                            <span className="text-xs font-mono text-[#64748B]">{tx.reference}</span>
                          </div>
                          <div className="text-sm font-medium text-[#0F172A] truncate mt-0.5">{tx.description}</div>
                        </div>
                        <MoneyCell amount={tx.amount} emphasizeNegative className="font-semibold text-sm shrink-0" />
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {matchedLedger.length > 0 && (
            <div className="card-surface overflow-hidden mb-6">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] flex justify-between items-center">
                <h2 className="text-sm font-semibold text-[#0F172A]">Matched Items</h2>
                <span className="text-xs text-[#64748B] tabular-nums">{matchedLedger.length} matched</span>
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {matchedLedger.map((tx) => (
                  <div key={`${tx.id}-${tx.reconItemId}`} className="px-4 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs tabular-nums text-[#64748B]">{formatDate(tx.date)} · {tx.reference}</div>
                      <div className="text-sm text-[#0F172A] truncate">{tx.description}</div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <MoneyCell amount={tx.amount} className="font-medium text-sm" />
                      {session.status === 'in_progress' && can('reconcile_bank') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleUnmatch(tx.reconItemId!)}
                          className="text-xs font-medium text-[#B45309] hover:underline"
                        >
                          Unmatch
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Reconciliation History */}
      <div className="card-surface overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0]">
          <h2 className="text-sm font-semibold text-[#0F172A]">Reconciliation History</h2>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead className="bg-slate-50/60 border-b border-[#E2E8F0]">
            <tr>
              <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Account</th>
              <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Statement Date</th>
              <th scope="col" className="px-4 py-2 text-left text-xs font-semibold text-[#64748B]">Status</th>
              <th scope="col" className="px-4 py-2 text-right text-xs font-semibold text-[#64748B]">Statement Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {history.map((h) => (
              <tr
                key={h.id}
                onClick={() => navigate(`/banking/reconcile/${h.id}`)}
                className="h-[40px] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <td className="px-4 py-2 font-medium text-[#1E5AA8]">{h.bankAccountName}</td>
                <td className="px-4 py-2 tabular-nums">{formatDate(h.statementDate)}</td>
                <td className="px-4 py-2"><StatusChip status={h.status} /></td>
                <td className="px-4 py-2 text-right"><MoneyCell amount={h.statementEndingBalance} className="font-medium" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Drawer open={adjOpen} title="Add Bank Charge / Adjustment" onClose={() => setAdjOpen(false)}>
        <div className="space-y-4">
          <p className="text-xs text-[#64748B]">
            Record unposted bank fees, SMS charges, or interest directly into the ledger to match the statement line.
          </p>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Description</label>
            <input
              type="text"
              value={adjDesc}
              onChange={(e) => setAdjDesc(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">
              Amount (negative for fee/charge, positive for interest)
            </label>
            <MoneyInput value={adjAmount} onChange={setAdjAmount} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAdjOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleAddAdjustment}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {busy ? 'Posting...' : 'Post & Clear'}
            </button>
          </div>
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmComplete}
        title="Complete bank reconciliation?"
        description="This locks the reconciled statement lines and updates the account's last reconciled date."
        confirmLabel="Complete Reconciliation"
        loading={busy}
        onConfirm={handleComplete}
        onCancel={() => setConfirmComplete(false)}
      />
    </div>
  );
}
