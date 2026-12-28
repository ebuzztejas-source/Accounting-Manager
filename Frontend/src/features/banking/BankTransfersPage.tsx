import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Plus } from 'lucide-react';
import { createBankTransfer, listBankAccounts, listBankTransfers, voidBankTransfer } from '../../api/banking';
import { listAccounts } from '../../api/accounting';
import type { BankTransfer } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { ReasonDialog } from '../../components/ReasonDialog';
import { StatusChip } from '../../components/StatusChip';
import { FilterBar } from '../../components/FilterBar';
import { YearFilter } from '../../components/YearFilter';
import { useToast } from '../../components/Toast';
import { formatDate, TODAY_ISO } from '../../lib/dates';

export function BankTransfersPage() {
  const { companyId, can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [showForm, setShowForm] = useState(false);
  const [date, setDate] = useState(TODAY_ISO);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState('0.00');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<BankTransfer | null>(null);
  const [attTarget, setAttTarget] = useState<BankTransfer | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [year, setYear] = useState<number | null>(null);

  const { data: banks = [] } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const { data: ledgerAccounts = [] } = useQuery({
    queryKey: ['accounts', companyId],
    queryFn: () => listAccounts(companyId || 'comp-mlima', { active: true }),
    enabled: !!companyId,
  });

  // Transfer legs: bank/cash accounts (bank_accounts rows) plus any asset
  // ledger account with subtype bank/cash that isn't already linked to one
  // (e.g. "Cash on Hand"). The backend resolves either id kind.
  const transferOptions = useMemo(() => {
    const linkedGlIds = new Set(banks.map((b) => b.glAccountId));
    return [
      ...banks.map((b) => ({
        id: b.id,
        label: `${b.bankName} — ${b.name}`,
      })),
      ...ledgerAccounts
        .filter(
          (a) =>
            a.type === 'asset' &&
            (a.subType === 'bank' || a.subType === 'cash') &&
            !linkedGlIds.has(a.id),
        )
        .map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` })),
    ];
  }, [banks, ledgerAccounts]);
  const optionLabel = (id: string) => transferOptions.find((o) => o.id === id)?.label ?? '';

  useEffect(() => {
    if (transferOptions.length >= 2 && !fromId && !toId) {
      setFromId(transferOptions[0].id);
      setToId(transferOptions[1].id);
    }
  }, [transferOptions, fromId, toId]);

  const { data: transfers = [], isLoading, error, refetch } = useQuery({
    queryKey: ['bank-transfers', companyId, year],
    queryFn: () => listBankTransfers(companyId || 'comp-mlima', year ?? undefined),
    enabled: !!companyId,
  });

  const handleSubmit = async () => {
    setFormError(null);
    if (!companyId || !fromId || !toId || Number(amount) <= 0) {
      setFormError(new Error('Select distinct accounts and enter an amount greater than zero.'));
      setConfirmOpen(false);
      return;
    }
    setSaving(true);
    try {
      const saved = await createBankTransfer(companyId, {
        date,
        fromAccountId: fromId,
        fromAccountName: optionLabel(fromId),
        toAccountId: toId,
        toAccountName: optionLabel(toId),
        amount,
        reference: reference || `TRF-${Date.now().toString().slice(-4)}`,
        notes,
      });
      await qc.invalidateQueries({ queryKey: ['bank-transfers'] });
      await qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      setShowForm(false);
      setAmount('0.00');
      setReference('');
      setNotes('');
      pushToast({ title: 'Transfer posted', message: saved.number, variant: 'success' });
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  const handleVoid = async (reason: string) => {
    if (!voidTarget) return;
    setSaving(true);
    setFormError(null);
    try {
      await voidBankTransfer(voidTarget.id, reason);
      await qc.invalidateQueries({ queryKey: ['bank-transfers'] });
      await qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      await qc.invalidateQueries({ queryKey: ['journal-entries'] });
      pushToast({ title: 'Transfer cancelled', message: voidTarget.number, variant: 'info' });
      setVoidTarget(null);
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
    }
  };

  const columns: DataTableColumn<BankTransfer>[] = [
    { key: 'number', header: 'Transfer #', render: (r) => <span className="font-medium text-[#1E5AA8]">{r.number}</span> },
    { key: 'date', header: 'Date', render: (r) => <span className="tabular-nums">{formatDate(r.date)}</span> },
    { key: 'from', header: 'From Account', render: (r) => r.fromAccountName },
    { key: 'to', header: 'To Account', render: (r) => r.toAccountName },
    { key: 'ref', header: 'Reference', render: (r) => <span className="font-mono text-xs text-[#64748B]">{r.reference}</span> },
    { key: 'amount', header: 'Amount', align: 'right', render: (r) => <MoneyCell amount={r.amount} className="font-semibold" /> },
    { key: 'status', header: 'Status', render: (r) => <StatusChip status={r.status ?? 'posted'} /> },
  ];

  return (
    <div>
      <PageHeader
        title="Bank Transfers"
        subtitle="Move funds between company bank accounts and petty cash"
        backTo="/banking/accounts"
        backLabel="Back to Bank Accounts"
        primaryAction={
          can('post_document') ? (
            <button
              type="button"
              onClick={() => setShowForm((s) => !s)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Transfer
            </button>
          ) : undefined
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      {showForm && (
        <div className="card-surface p-4 mb-5 space-y-4">
          <h2 className="text-sm font-semibold text-[#0F172A]">Record Inter-Account Transfer</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <DatePicker id="trf-date" label="Transfer Date" value={date} onChange={setDate} />
            <div>
              <label htmlFor="trf-from" className="block text-xs font-medium text-[#0F172A] mb-1">From Account</label>
              <select
                id="trf-from"
                value={fromId}
                onChange={(e) => setFromId(e.target.value)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                {transferOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="trf-to" className="block text-xs font-medium text-[#0F172A] mb-1">To Account</label>
              <select
                id="trf-to"
                value={toId}
                onChange={(e) => setToId(e.target.value)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                {transferOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="trf-amt" className="block text-xs font-medium text-[#0F172A] mb-1">Amount (TZS)</label>
              <MoneyInput id="trf-amt" value={amount} onChange={setAmount} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="trf-ref" className="block text-xs font-medium text-[#0F172A] mb-1">Reference</label>
              <input
                id="trf-ref"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label htmlFor="trf-notes" className="block text-xs font-medium text-[#0F172A] mb-1">Notes</label>
              <input
                id="trf-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              Post Transfer
            </button>
          </div>
        </div>
      )}

      <FilterBar>
        <YearFilter value={year} onChange={setYear} />
      </FilterBar>

      <DataTable
        rows={transfers}
        columns={columns}
        getRowKey={(r) => r.id}
        rowActions={(r) => (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setAttTarget(r)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
            >
              <Paperclip className="w-3.5 h-3.5" />
              Files
            </button>
            {(r.status ?? 'posted') !== 'void' && can('void_document') ? (
              <button
                type="button"
                onClick={() => setVoidTarget(r)}
                className="text-xs font-medium text-[#B91C1C] hover:underline"
              >
                Cancel
              </button>
            ) : null}
          </div>
        )}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        emptyTitle="No bank transfers recorded"
        emptyDescription="Transfer funds between bank accounts or replenish petty cash."
      />

      <ConfirmDialog
        open={confirmOpen}
        title="Post bank transfer?"
        description="This immediately adjusts the ledger balances of both selected bank accounts."
        confirmLabel="Post Transfer"
        loading={saving}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmOpen(false)}
      />

      <ReasonDialog
        open={Boolean(voidTarget)}
        title={`Cancel transfer ${voidTarget?.number ?? ''}`}
        description="Cancelling reverses the ledger transfer between both accounts."
        loading={saving}
        onConfirm={handleVoid}
        onCancel={() => setVoidTarget(null)}
      />

      {attTarget && (
        <EntityAttachmentsDialog
          open
          onClose={() => setAttTarget(null)}
          entityType="bank_transfer"
          entityId={attTarget.id}
          title={`Transfer ${attTarget.number}`}
        />
      )}
    </div>
  );
}
