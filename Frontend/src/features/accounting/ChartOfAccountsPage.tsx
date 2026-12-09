import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { deleteAccount, listAccounts, postOpeningBalances, saveAccount, type OpeningBalanceLine } from '../../api/accounting';
import type { Account, AccountType } from '../../api/types';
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
  const [subType, setSubType] = useState('Operating Expense');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Opening balances drawer
  const [obOpen, setObOpen] = useState(false);
  const [obDate, setObDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [obAmounts, setObAmounts] = useState<Record<string, string>>({});
  const [obSaving, setObSaving] = useState(false);

  const { data: accounts = [], isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'accounts'],
    queryFn: () => listAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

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
    setSubType(acc?.subType ?? 'Operating Expense');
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
      const res = await postOpeningBalances(obDate, lines, status);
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
        primaryAction={
          <div className="flex items-center gap-2">
            {can('edit_journal') ? (
              <button
                type="button"
                onClick={() => {
                  setObAmounts({});
                  setObOpen(true);
                }}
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
                  {g.items.map((acc) => (
                    <tr key={acc.id} className="h-[40px] hover:bg-[#F1F5F9]">
                      <td className="px-4 py-2 font-mono text-xs text-[#64748B] w-24">{acc.code}</td>
                      <td className="px-3 py-2 font-medium text-[#0F172A]">{acc.name}</td>
                      <td className="px-3 py-2 text-xs text-[#64748B] w-44">{acc.subType}</td>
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
                  ))}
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
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Sub-type</label>
            <input
              type="text"
              value={subType}
              onChange={(e) => setSubType(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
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
        open={obOpen}
        title="Opening Balances"
        subtitle="Enter the balance each account started with. Assets & expenses post as debits; liabilities, equity & income post as credits. Any difference auto-posts to Opening Balance Equity."
        onClose={() => setObOpen(false)}
        widthClass="max-w-3xl"
      >
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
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
        <div className="px-5 py-3 border-t border-[#E2E8F0] flex justify-end gap-2">
          <button type="button" onClick={() => setObOpen(false)} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
            Cancel
          </button>
          <button
            type="button"
            disabled={obSaving || !obDate}
            onClick={() => void handleOpeningBalances('draft')}
            className="px-3.5 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
          >
            Save as Draft
          </button>
          <button
            type="button"
            disabled={obSaving || !obDate}
            onClick={() => void handleOpeningBalances('posted')}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-[6px] disabled:opacity-50"
          >
            {obSaving ? 'Posting…' : 'Post opening balances'}
          </button>
        </div>
      </Drawer>
    </div>
  );
}
