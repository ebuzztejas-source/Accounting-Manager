import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { deleteAccount, listAccounts, saveAccount } from '../../api/accounting';
import type { Account, AccountType } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Drawer } from '../../components/Drawer';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatTZS, sumMoney } from '../../lib/money';

const TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income & Revenue',
  expense: 'Direct Costs & Expenses',
};

const TYPE_ORDER: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];

export function ChartOfAccountsPage() {
  const { companyId, can } = useAuth();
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

  return (
    <div>
      <PageHeader
        title="Chart of Accounts"
        subtitle="General ledger account tree grouped by financial statement classification"
        primaryAction={
          can('manage_settings') ? (
            <button
              type="button"
              onClick={() => openDrawer()}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New Account
            </button>
          ) : undefined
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
    </div>
  );
}
