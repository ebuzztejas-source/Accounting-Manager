import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { deleteJournalEntry, getJournalEntry, listAccounts, reverseJournalEntry, saveJournalEntry } from '../../api/accounting';
import { listProjects } from '../../api/projects';
import type { JournalLine } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDeferredNavigate } from '../../components/useDeferredNavigate';
import { TODAY_ISO } from '../../lib/dates';
import { absMoney, formatTZS, isZeroMoney, subMoney, sumMoney } from '../../lib/money';

function emptyLine(): JournalLine {
  return {
    id: `jl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    accountId: '',
    accountCode: '',
    accountName: '',
    description: '',
    debit: '0.00',
    credit: '0.00',
  };
}

export function JournalEntryEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();

  const { data: existing, isLoading, error, refetch } = useQuery({
    queryKey: ['journal', id],
    queryFn: () => getJournalEntry(id!),
    enabled: !isNew && !!id,
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', companyId],
    queryFn: () => listAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const { data: projects = [] } = useQuery({
    queryKey: ['projects', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const [date, setDate] = useState(TODAY_ISO);
  const [reference, setReference] = useState('');
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<JournalLine[]>([emptyLine(), emptyLine()]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [confirmPost, setConfirmPost] = useState(false);
  const [confirmReverse, setConfirmReverse] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (existing) {
      setDate(existing.date);
      setReference(existing.reference);
      setMemo(existing.memo);
      setLines(existing.lines.length >= 2 ? existing.lines : [emptyLine(), emptyLine()]);
      setDirty(false);
    }
  }, [existing]);

  const totalDebit = useMemo(() => sumMoney(lines.map((l) => l.debit)), [lines]);
  const totalCredit = useMemo(() => sumMoney(lines.map((l) => l.credit)), [lines]);
  const difference = useMemo(() => subMoney(totalDebit, totalCredit), [totalDebit, totalCredit]);
  const validLineCount = lines.filter((l) => l.accountId && (Number(l.debit) > 0 || Number(l.credit) > 0)).length;
  const isBalanced = isZeroMoney(difference) && Number(totalDebit) > 0 && validLineCount >= 2;
  const isLocked = existing !== undefined && existing.status !== 'draft';

  const updateLine = (idx: number, patch: Partial<JournalLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
    setDirty(true);
  };

  const handleSave = async (postNow: boolean) => {
    setFormError(null);
    const activeLines = lines.filter(
      (l) => l.accountId || Number(l.debit) > 0 || Number(l.credit) > 0,
    );
    if (activeLines.length === 0) {
      setFormError(new Error('Enter at least one journal line before saving.'));
      setConfirmPost(false);
      return;
    }
    if (activeLines.some((l) => !l.accountId)) {
      setFormError(new Error('Every journal line must have a General Ledger account selected.'));
      setConfirmPost(false);
      return;
    }
    if (activeLines.some((l) => (Number(l.debit) > 0) === (Number(l.credit) > 0))) {
      setFormError(new Error('Each journal line must have either a debit or a credit amount greater than zero.'));
      setConfirmPost(false);
      return;
    }
    if (postNow && activeLines.length < 2) {
      setFormError(new Error('A posted journal entry requires at least two lines.'));
      setConfirmPost(false);
      return;
    }
    setSaving(true);
    try {
      const saved = await saveJournalEntry(companyId || 'comp-mlima', {
        id: isNew ? undefined : id,
        date,
        reference,
        memo,
        lines: activeLines,
        postNow,
      });
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['journals'] });
      await qc.invalidateQueries({ queryKey: ['journal', saved.id] });
      pushToast({
        title: postNow ? 'Journal entry posted' : 'Journal draft saved',
        message: saved.number,
        variant: 'success',
      });
      if (isNew && saved.id) deferredNavigate(`/accounting/journal/${saved.id}`, { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmPost(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setSaving(true);
    setFormError(null);
    try {
      await deleteJournalEntry(existing.id);
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['journals'] });
      qc.removeQueries({ queryKey: ['journal', existing.id] });
      pushToast({ title: 'Journal draft deleted', message: existing.number, variant: 'info' });
      deferredNavigate('/accounting/journal', { replace: true });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  const handleReverse = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      const rev = await reverseJournalEntry(existing.id);
      await qc.invalidateQueries({ queryKey: ['journals'] });
      await qc.invalidateQueries({ queryKey: ['journal', existing.id] });
      pushToast({ title: 'Journal reversed', message: `Created ${rev.number}`, variant: 'info' });
      deferredNavigate(`/accounting/journal/${rev.id}`);
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmReverse(false);
    }
  };

  if (!isNew && isLoading) return <Skeleton className="h-80 w-full" />;
  if (!isNew && error) return <ErrorBanner error={error} onRetry={() => refetch()} />;

  return (
    <div>
      <UnsavedChangesGuard isDirty={dirty} />
      <PageHeader
        title={isNew ? 'New Journal Entry' : `Journal ${existing?.number ?? ''}`}
        subtitle={existing ? existing.memo : 'Manual double-entry general ledger posting'}
        backTo="/accounting/journal"
        backLabel="Back to Journal Entries"
        secondaryActions={
          <>
            {existing && <StatusChip status={existing.status} />}
            {existing?.status === 'posted' && can('reverse_journal') && (
              <button
                type="button"
                onClick={() => setConfirmReverse(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#B45309] bg-white border border-amber-200 hover:bg-amber-50 rounded-[6px]"
              >
                <RotateCcw className="w-4 h-4" />
                Reverse Entry
              </button>
            )}
            {!isNew && existing?.status === 'draft' && can('edit_journal') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px]"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            )}
            {!isLocked && can('edit_journal') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                Save Draft
              </button>
            )}
          </>
        }
        primaryAction={
          !isLocked && can('post_document') ? (
            <button
              type="button"
              disabled={saving || !isBalanced}
              onClick={() => setConfirmPost(true)}
              className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Post Journal
            </button>
          ) : undefined
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <DatePicker
          id="jrn-date"
          label="Journal Date"
          required
          disabled={isLocked}
          value={date}
          onChange={(v) => {
            setDate(v);
            setDirty(true);
          }}
        />
        <div>
          <label htmlFor="jrn-ref" className="block text-xs font-medium text-[#0F172A] mb-1">
            Reference
          </label>
          <input
            id="jrn-ref"
            type="text"
            disabled={isLocked}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value);
              setDirty(true);
            }}
            placeholder="e.g., ADJ-DEC-01"
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          />
        </div>
        <div>
          <label htmlFor="jrn-memo" className="block text-xs font-medium text-[#0F172A] mb-1">
            Memo / Narrative
          </label>
          <input
            id="jrn-memo"
            type="text"
            disabled={isLocked}
            value={memo}
            onChange={(e) => {
              setMemo(e.target.value);
              setDirty(true);
            }}
            placeholder="Reason for journal entry"
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          />
        </div>
      </div>

      {/* Debit / Credit lines table + Running difference indicator */}
      <div className="card-surface overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[#0F172A] uppercase tracking-wide">Journal Lines</h2>
          <div
            className={`px-2.5 py-1 rounded text-xs font-semibold tabular-nums ${
              isBalanced
                ? 'bg-[#DCFCE7] text-[#15803D]'
                : 'bg-[#FEF3C7] text-[#B45309]'
            }`}
          >
            {isBalanced ? 'Balanced (Difference: TSh 0.00)' : `Out of balance by ${formatTZS(absMoney(difference))}`}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm min-w-[780px]">
            <thead className="bg-slate-50/70 border-b border-[#E2E8F0]">
              <tr>
                <th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-[#64748B] w-64">Account</th>
                <th scope="col" className="px-2 py-2 text-left text-xs font-semibold text-[#64748B]">Description</th>
                <th scope="col" className="px-2 py-2 text-left text-xs font-semibold text-[#64748B] w-44">Project</th>
                <th scope="col" className="px-2 py-2 text-right text-xs font-semibold text-[#64748B] w-36">Debit</th>
                <th scope="col" className="px-2 py-2 text-right text-xs font-semibold text-[#64748B] w-36">Credit</th>
                {!isLocked && <th scope="col" className="px-2 py-2 w-10" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {lines.map((line, idx) => (
                <tr key={line.id} className="hover:bg-[#F1F5F9]/60">
                  <td className="px-3 py-2">
                    <select
                      disabled={isLocked}
                      aria-label={`Line ${idx + 1} account`}
                      value={line.accountId}
                      onChange={(e) => {
                        const acc = accounts.find((a) => a.id === e.target.value);
                        updateLine(idx, {
                          accountId: acc?.id ?? '',
                          accountCode: acc?.code ?? '',
                          accountName: acc?.name ?? '',
                        });
                      }}
                      className="w-full h-9 px-2 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                    >
                      <option value="">Select account...</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={line.description}
                      onChange={(e) => updateLine(idx, { description: e.target.value })}
                      placeholder="Line memo"
                      className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <select
                      disabled={isLocked}
                      value={line.projectId ?? ''}
                      onChange={(e) => {
                        const p = projects.find((item) => item.id === e.target.value);
                        updateLine(idx, { projectId: p?.id, projectName: p?.name });
                      }}
                      className="w-full h-9 px-2 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
                    >
                      <option value="">None</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <MoneyInput
                      disabled={isLocked}
                      ariaLabel={`Line ${idx + 1} debit`}
                      value={line.debit}
                      onChange={(v) => updateLine(idx, { debit: v, credit: Number(v) > 0 ? '0.00' : line.credit })}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <MoneyInput
                      disabled={isLocked}
                      ariaLabel={`Line ${idx + 1} credit`}
                      value={line.credit}
                      onChange={(v) => updateLine(idx, { credit: v, debit: Number(v) > 0 ? '0.00' : line.debit })}
                    />
                  </td>
                  {!isLocked && (
                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        disabled={lines.length <= 2}
                        onClick={() => {
                          setLines((prev) => prev.filter((_, i) => i !== idx));
                          setDirty(true);
                        }}
                        className="p-1.5 text-[#64748B] hover:text-[#B91C1C] disabled:opacity-30"
                        aria-label="Remove line"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-[#E2E8F0] font-semibold">
              <tr className="h-[40px]">
                <td colSpan={3} className="px-3 py-2 text-right text-xs text-[#64748B] uppercase">
                  Totals
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(totalDebit)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatTZS(totalCredit)}</td>
                {!isLocked && <td />}
              </tr>
            </tfoot>
          </table>
        </div>

        {!isLocked && (
          <div className="px-4 py-2.5 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => {
                setLines((prev) => [...prev, emptyLine()]);
                setDirty(true);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E5AA8] hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              Add journal line
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmPost}
        title="Post journal entry?"
        description="Posting updates all affected General Ledger account balances."
        confirmLabel="Post Journal"
        loading={saving}
        onConfirm={() => handleSave(true)}
        onCancel={() => setConfirmPost(false)}
      />

      <ConfirmDialog
        open={confirmReverse}
        title="Reverse posted journal entry?"
        description="This creates a new offsetting journal entry today swapping debits and credits."
        confirmLabel="Reverse Entry"
        tone="warning"
        loading={saving}
        onConfirm={handleReverse}
        onCancel={() => setConfirmReverse(false)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Delete draft journal entry?"
        description="This permanently removes this unposted draft journal entry."
        confirmLabel="Delete Draft"
        tone="danger"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
