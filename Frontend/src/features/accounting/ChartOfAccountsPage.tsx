import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { deleteAccount, deleteOpeningBalances, getJournalEntry, listAccountContactBalances, listAccounts, listJournalEntries, postOpeningBalances, saveAccount, type OpeningBalanceLine } from '../../api/accounting';
import { createContact } from '../../api/contacts';
import type { Account, AccountType, JournalEntry } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatTZS, parseMoneyInput, sumMoney } from '../../lib/money';

const TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income & Revenue',
  expense: 'Direct Costs & Expenses',
};

const TYPE_ORDER: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];

/** Formats digits with thousands separators as the user types (e.g. 1,000,000). */
function formatAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dot = cleaned.indexOf('.');
  const intDigits = (dot === -1 ? cleaned : cleaned.slice(0, dot)).replace(/[^0-9]/g, '');
  const dec = dot === -1 ? '' : cleaned.slice(dot + 1).replace(/[^0-9]/g, '').slice(0, 2);
  const grouped = intDigits ? Number(intDigits).toLocaleString('en-US') : '';
  if (dot !== -1) return `${grouped || '0'}.${dec}`;
  return grouped;
}

export function ChartOfAccountsPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('expense');
  const [subType, setSubType] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Opening balances drawer
  const [obOpen, setObOpen] = useState(false);
  const [obDate, setObDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [obAmounts, setObAmounts] = useState<Record<string, string>>({});
  const [obSaving, setObSaving] = useState(false);
  const [obExisting, setObExisting] = useState<JournalEntry[]>([]);
  const [obLoading, setObLoading] = useState(false);
  const [obDeleting, setObDeleting] = useState(false);

  // Creditor / debtor quick-add (creates a contact shown under AP / AR)
  const [partyDrawer, setPartyDrawer] = useState<'creditor' | 'debtor' | null>(null);
  const [partyName, setPartyName] = useState('');
  const [partyTin, setPartyTin] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [partyEmail, setPartyEmail] = useState('');
  const [partySaving, setPartySaving] = useState(false);

  const { data: accounts = [], isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'accounts'],
    queryFn: () => listAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const apArAccounts = useMemo(
    () => accounts.filter((a) => a.systemKey === 'AP' || a.systemKey === 'AR'),
    [accounts],
  );
  const contactBalancesQuery = useQuery({
    queryKey: ['account-contact-balances', companyId, apArAccounts.map((a) => a.id).join(',')],
    queryFn: async () => {
      const entries = await Promise.all(
        apArAccounts.map(async (a) => [a.id, await listAccountContactBalances(a.id)] as const),
      );
      return Object.fromEntries(entries);
    },
    enabled: !!companyId && apArAccounts.length > 0,
  });
  const contactBalances = contactBalancesQuery.data ?? {};

  const grouped = useMemo(() => {
    return TYPE_ORDER.map((t) => {
      const items = accounts.filter((a) => a.type === t);
      return { type: t, label: TYPE_LABELS[t], items, total: sumMoney(items.map((i) => i.balance)) };
    });
  }, [accounts]);

  const openDrawer = (acc?: Account) => {
    setEditing(acc ?? null);
    setCode(acc?.code ?? '');
    setName(acc?.name ?? '');
    setType(acc?.type ?? 'expense');
    setSubType(acc?.subType ?? '');
    setActive(acc?.active ?? true);
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    if (!code.trim() || !name.trim() || !companyId) return;
    setSaving(true);
    try {
      await saveAccount(companyId, {
        id: editing?.id,
        code: code.trim(),
        name: name.trim(),
        type,
        subType: subType.trim(),
        active,
      });
      await qc.invalidateQueries({ queryKey: [companyId, 'accounts'] });
      setDrawerOpen(false);
      pushToast({ title: editing ? 'Account updated' : 'Account created', variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (acc: Account) => {
    setDeletingId(acc.id);
    try {
      await deleteAccount(acc.id);
      await qc.invalidateQueries({ queryKey: [companyId, 'accounts'] });
      pushToast({ title: 'Account deleted', message: acc.name, variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Cannot delete account',
        message: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const obDebitTotal = sumMoney(
    accounts
      .filter((a) => a.type === 'asset' || a.type === 'expense')
      .map((a) => parseMoneyInput(obAmounts[a.id] ?? '0'))
  );
  const obCreditTotal = sumMoney(
    accounts
      .filter((a) => a.type === 'liability' || a.type === 'equity' || a.type === 'income')
      .map((a) => parseMoneyInput(obAmounts[a.id] ?? '0'))
  );

  const openObDrawer = async () => {
    setObAmounts({});
    setObExisting([]);
    setObOpen(true);
    if (!companyId) return;
    setObLoading(true);
    try {
      const list = await listJournalEntries(companyId, { sourceType: 'opening' });
      const live = list.filter((e) => e.status === 'draft' || e.status === 'posted');
      const amounts: Record<string, number> = {};
      for (const entry of live) {
        const detail = await getJournalEntry(entry.id);
        for (const line of detail.lines) {
          const amt = Number(line.debit) > 0 ? Number(line.debit) : Number(line.credit);
          if (amt > 0) amounts[line.accountId] = (amounts[line.accountId] ?? 0) + amt;
        }
      }
      setObExisting(live);
      setObAmounts(
        Object.fromEntries(
          Object.entries(amounts).map(([id, amt]) => [id, formatAmountInput(amt.toFixed(2))]),
        ),
      );
    } catch {
      // Prefill is best-effort — the drawer still works blank.
    } finally {
      setObLoading(false);
    }
  };

  const openPartyDrawer = (kind: 'creditor' | 'debtor') => {
    setPartyName('');
    setPartyTin('');
    setPartyPhone('');
    setPartyEmail('');
    setPartyDrawer(kind);
  };

  const handleCreateParty = async () => {
    if (!partyName.trim() || !companyId || !partyDrawer) return;
    setPartySaving(true);
    try {
      await createContact(companyId, {
        type: partyDrawer === 'creditor' ? 'supplier' : 'client',
        name: partyName.trim(),
        tin: partyTin.trim(),
        vrn: '',
        phone: partyPhone.trim(),
        email: partyEmail.trim(),
        address: '',
        creditLimit: '0.00',
      });
      await qc.invalidateQueries({ queryKey: ['account-contact-balances'] });
      await qc.invalidateQueries({ queryKey: [companyId, 'contacts'] });
      setPartyDrawer(null);
      pushToast({
        title: partyDrawer === 'creditor' ? 'Creditor added' : 'Debtor added',
        message: partyName.trim(),
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setPartySaving(false);
    }
  };

  const handleDeleteOpeningBalances = async () => {
    if (!obExisting.length) return;
    if (!window.confirm('Remove all opening balances? Posted entries will be reversed and drafts deleted.')) return;
    setObDeleting(true);
    try {
      const res = await deleteOpeningBalances(obDate || undefined);
      await qc.invalidateQueries({ queryKey: [companyId, 'accounts'] });
      await qc.invalidateQueries({ queryKey: ['journals'] });
      setObOpen(false);
      pushToast({
        title: 'Opening balances removed',
        message: `${res.cleared} entr${res.cleared === 1 ? 'y' : 'ies'} cleared`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setObDeleting(false);
    }
  };

  const handleOpeningBalances = async (status: 'draft' | 'posted') => {
    if (!obDate) return;
    const lines: OpeningBalanceLine[] = [];
    for (const a of accounts) {
      const amt = parseMoneyInput(obAmounts[a.id] ?? '0');
      if (!amt || Number(amt) === 0) continue;
      const debitSide = a.type === 'asset' || a.type === 'expense';
      lines.push(debitSide ? { accountId: a.id, debit: amt } : { accountId: a.id, credit: amt });
    }
    if (lines.length === 0) {
      pushToast({ title: 'Nothing to post', message: 'Enter at least one opening balance.', variant: 'warning' });
      return;
    }
    setObSaving(true);
    try {
      const res = await postOpeningBalances(obDate, lines, status, obExisting.length > 0);
      await qc.invalidateQueries({ queryKey: [companyId, 'accounts'] });
      await qc.invalidateQueries({ queryKey: ['journals'] });
      setObOpen(false);
      pushToast({
        title: status === 'draft' ? 'Opening balances saved as draft' : 'Opening balances posted',
        message: `${res.entryNo} — ${lines.length} account${lines.length > 1 ? 's' : ''}`,
        variant: 'success',
      });
      if (status === 'draft' && res.id) {
        navigate(`/accounting/journal/${res.id}`);
      }
    } catch (err) {
      pushToast({
        title: 'Opening balances failed',
        message: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setObSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Chart of Accounts"
        subtitle="General ledger account tree grouped by financial statement classification"
        secondaryActions={
          can('create_document') ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openPartyDrawer('creditor')}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] hover:bg-[#CCFBF1] rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                Creditor
              </button>
              <button
                type="button"
                onClick={() => openPartyDrawer('debtor')}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#1E5AA8] bg-[#EFF6FF] border border-[#BFDBFE] hover:bg-[#DBEAFE] rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                Debtor
              </button>
            </div>
          ) : undefined
        }
        primaryAction={
          <div className="flex items-center gap-2">
            {can('edit_journal') ? (
              <button
                type="button"
                onClick={() => void openObDrawer()}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] hover:bg-[#CCFBF1] rounded-[6px]"
              >
                Opening Balances
              </button>
            ) : null}
            {can('manage_settings') ? (
              <button
                type="button"
                onClick={() => openDrawer()}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
              >
                <Plus className="w-4 h-4" />
                New Account
              </button>
            ) : null}
          </div>
        }
      />

      {error ? (
        <ErrorBanner error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <div className="space-y-4">
          {grouped.map((g) => (
            <div key={g.type} className="card-surface overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#0F172A]">{g.label}</h2>
                <span className="text-xs font-semibold tabular-nums text-[#0F172A]">{formatTZS(g.total)}</span>
              </div>
              <table className="w-full border-collapse text-sm">
                <tbody className="divide-y divide-[#E2E8F0]">
                  {g.items.map((acc) => {
                    const creditNormal =
                      acc.type === 'liability' || acc.type === 'equity' || acc.type === 'income';
                    const subs = (contactBalances[acc.id] ?? [])
                      .filter((s) =>
                        acc.systemKey === 'AP'
                          ? s.type === 'supplier' || s.type === 'both'
                          : acc.systemKey === 'AR'
                            ? s.type === 'client' || s.type === 'both'
                            : false,
                      )
                      .map((s) => ({
                        ...s,
                        net: creditNormal
                          ? Number(s.credit) - Number(s.debit)
                          : Number(s.debit) - Number(s.credit),
                      }))
                      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name));
                    return (
                      <Fragment key={acc.id}>
                        <tr className="h-[40px] hover:bg-[#F1F5F9]">
                          <td className="px-3 py-2 font-mono text-xs text-[#64748B] w-24">{acc.code}</td>
                          <td className="px-3 py-2 font-medium text-[#0F172A]">{acc.name}</td>
                          <td className="px-3 py-2 text-right w-44">
                            <MoneyCell amount={acc.balance} className="font-medium" />
                          </td>
                          <td className="px-4 py-2 text-right w-28">
                            {can('manage_settings') && (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openDrawer(acc)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] hover:underline"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(acc.system) || deletingId === acc.id}
                                  title={
                                    acc.system
                                      ? 'System accounts cannot be deleted'
                                      : 'Delete account (fails if ledger lines exist — deactivate instead)'
                                  }
                                  aria-label={`Delete account ${acc.code} ${acc.name}`}
                                  onClick={() => void handleDelete(acc)}
                                  className="inline-flex items-center text-xs font-medium text-[#B91C1C] hover:underline disabled:text-[#94A3B8] disabled:no-underline disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                        {subs.map((s) => (
                          <tr key={s.contactId} className="bg-slate-50/70">
                            <td className="px-3 py-1.5 font-mono text-[11px] text-[#94A3B8]">{acc.code}</td>
                            <td className="px-3 py-1.5 pl-8">
                              <button
                                type="button"
                                onClick={() => navigate(`/contacts/${s.contactId}`)}
                                className="text-xs font-medium text-[#1E5AA8] hover:underline"
                              >
                                {acc.systemKey === 'AP' ? 'Creditor: ' : 'Debtor: '}
                                {s.name}
                              </button>
                              <span className="ml-2 text-[11px] text-[#94A3B8] capitalize">{s.type}</span>
                            </td>
                            <td className="px-3 py-1.5 text-right w-44">
                              <span className="text-xs tabular-nums text-[#0F172A]">
                                {formatTZS(s.net.toFixed(2))}
                              </span>
                            </td>
                            <td className="px-4 py-1.5" />
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      <Drawer open={drawerOpen} title={editing ? 'Edit Account' : 'Add Ledger Account'} onClose={() => setDrawerOpen(false)}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">Account Code *</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g., 5250"
                className="w-full h-9 px-2.5 text-sm font-mono border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">Account Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              >
                {TYPE_ORDER.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Account Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Survey & Geotechnical Fees"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          {editing ? (
            <p className="text-[11px] text-[#64748B]">
              To change this account's opening balance, use{' '}
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  void openObDrawer();
                }}
                className="text-[#1E5AA8] font-medium hover:underline"
              >
                Opening Balances
              </button>{' '}
              — amounts there feed every report and ledger calculation.
            </p>
          ) : null}
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Active account</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDrawerOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !code.trim() || !name.trim()}
              onClick={handleSave}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
            >
              {saving ? 'Saving...' : 'Save Account'}
            </button>
          </div>
        </div>
      </Drawer>

      <Drawer
        open={partyDrawer !== null}
        title={partyDrawer === 'creditor' ? 'New Creditor' : 'New Debtor'}
        subtitle={
          partyDrawer === 'creditor'
            ? 'Adds a supplier — they appear under Accounts Payable once billed.'
            : 'Adds a client — they appear under Accounts Receivable once invoiced.'
        }
        onClose={() => setPartyDrawer(null)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Name *</label>
            <input
              type="text"
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              placeholder={partyDrawer === 'creditor' ? 'e.g., Juma Hardware Suppliers' : 'e.g., Kili Construction Ltd'}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">TRA TIN</label>
              <input
                type="text"
                value={partyTin}
                onChange={(e) => setPartyTin(e.target.value)}
                placeholder="100-123-456"
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1">Phone</label>
              <input
                type="text"
                value={partyPhone}
                onChange={(e) => setPartyPhone(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Email</label>
            <input
              type="email"
              value={partyEmail}
              onChange={(e) => setPartyEmail(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPartyDrawer(null)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={partySaving || !partyName.trim()}
              onClick={() => void handleCreateParty()}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px] disabled:opacity-50"
            >
              {partySaving ? 'Saving...' : partyDrawer === 'creditor' ? 'Add Creditor' : 'Add Debtor'}
            </button>
          </div>
        </div>
      </Drawer>

      <Drawer
        open={obOpen}
        title="Opening Balances"
        subtitle="Enter the balance each account started with. Assets & expenses post as debits; liabilities, equity & income post as credits. Any difference auto-posts to Opening Balance Equity."
        onClose={() => setObOpen(false)}
        widthClass="max-w-3xl"
      >
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {obLoading ? (
            <p className="text-xs text-[#64748B]">Loading existing opening balances…</p>
          ) : obExisting.length > 0 ? (
            <p className="text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-[6px] px-3 py-2">
              {obExisting.length} existing opening balance{obExisting.length > 1 ? 's' : ''} found
              ({obExisting.map((e) => e.number).join(', ')}). Amounts are prefilled — saving will reverse the
              posted entries and post the new ones.
            </p>
          ) : null}
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-[#0F172A]">Opening date</label>
            <input
              type="date"
              value={obDate}
              onChange={(e) => setObDate(e.target.value)}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="border border-[#E2E8F0] rounded-[6px] overflow-hidden">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-[#E2E8F0]">
                  <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">Code</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">Account</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">Type</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-[#64748B] w-40">Opening balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {accounts.map((a) => (
                  <tr key={a.id} className="h-10">
                    <td className="px-3 py-1 font-mono text-xs text-[#64748B]">{a.code}</td>
                    <td className="px-3 py-1 font-medium text-[#0F172A]">{a.name}</td>
                    <td className="px-3 py-1 text-xs text-[#64748B]">{TYPE_LABELS[a.type]}</td>
                    <td className="px-3 py-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={obAmounts[a.id] ?? ''}
                        onChange={(e) =>
                          setObAmounts((m) => ({ ...m, [a.id]: formatAmountInput(e.target.value) }))
                        }
                        placeholder="0"
                        className="w-full h-8 px-2 text-sm text-right tabular-nums bg-white border border-[#E2E8F0] rounded-[4px]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-[#E2E8F0]">
                  <td colSpan={3} className="px-3 py-2 text-xs font-semibold text-[#0F172A]">Totals (debits / credits)</td>
                  <td className="px-3 py-2 text-right text-xs font-semibold tabular-nums">
                    {formatTZS(obDebitTotal)} / {formatTZS(obCreditTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-[#64748B]">
            Tip: for the bank account, enter the bank's real balance (e.g. cash at hand, bank balance) on its account —
            e.g. <strong>1010 Cash on Hand</strong> or the bank ledger account.
          </p>
        </div>
        <div className="px-5 py-3 border-t border-[#E2E8F0] flex justify-between gap-2">
          <div>
            {obExisting.length > 0 && (
              <button
                type="button"
                disabled={obDeleting || obSaving}
                onClick={() => void handleDeleteOpeningBalances()}
                className="px-3.5 py-2 text-sm font-medium text-[#B91C1C] bg-white border border-red-200 hover:bg-red-50 rounded-[6px] disabled:opacity-50"
              >
                {obDeleting ? 'Removing…' : 'Remove opening balances'}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setObOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Cancel
            </button>
            <button
              type="button"
              disabled={obSaving || obLoading || !obDate}
              onClick={() => void handleOpeningBalances('draft')}
              className="px-3.5 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
            >
              Save as Draft
            </button>
            <button
              type="button"
              disabled={obSaving || obLoading || !obDate}
              onClick={() => void handleOpeningBalances('posted')}
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-[6px] disabled:opacity-50"
            >
              {obSaving ? 'Posting…' : obExisting.length > 0 ? 'Replace opening balances' : 'Post opening balances'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
