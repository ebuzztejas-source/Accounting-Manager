import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listTaxRates, saveTaxRate } from '../../api/settings';
import type { TaxRate } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';

export function TaxRatesPage() {
  const { companyId, can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const canManage = can('manage_settings');

  const { data: taxRates = [], isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'tax-rates'],
    queryFn: listTaxRates,
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<TaxRate | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [rate, setRate] = useState('18.00');
  const [isDefault, setIsDefault] = useState(false);
  const [active, setActive] = useState(true);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setCode('');
    setRate('18.00');
    setIsDefault(false);
    setActive(true);
    setDrawerOpen(true);
  };

  const openEdit = (t: TaxRate) => {
    setEditing(t);
    setName(t.name);
    setCode(t.code);
    setRate(t.rate);
    setIsDefault(t.isDefault);
    setActive(t.active);
    setDrawerOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      saveTaxRate({
        id: editing?.id,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        rate: Number(rate || 0).toFixed(2),
        isDefault,
        active,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [companyId, 'tax-rates'] });
      setDrawerOpen(false);
      pushToast({ title: 'Tax rate saved', variant: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Save failed', message: err instanceof Error ? err.message : 'Unable to save tax rate', variant: 'error' });
    },
  });

  const columns: DataTableColumn<TaxRate>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (t) => <span className="font-mono text-xs font-medium text-[#0F2A43]">{t.code}</span>,
    },
    {
      key: 'name',
      header: 'Tax Name',
      sortValue: (t) => t.name,
      render: (t) => (
        <div className="flex items-center gap-2">
          <span className="font-medium text-[#0F172A]">{t.name}</span>
          {t.isDefault && (
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#DBEAFE] text-[#1D4ED8]">
              Default
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'rate',
      header: 'Rate (%)',
      align: 'right',
      sortValue: (t) => Number(t.rate),
      render: (t) => <span className="tabular-nums font-medium">{t.rate}%</span>,
    },
    {
      key: 'active',
      header: 'Status',
      render: (t) => <StatusChip status={t.active ? 'active' : 'void'} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Tax Rates"
        subtitle="Configure Tanzania TRA VAT schedules (18% standard, 0% zero-rated, exempt)"
        primaryAction={
          canManage ? (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Tax Rate</span>
            </button>
          ) : undefined
        }
      />

      <DataTable
        rows={taxRates}
        columns={columns}
        getRowKey={(t) => t.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        rowActions={(t) =>
          canManage ? (
            <button
              type="button"
              onClick={() => openEdit(t)}
              className="px-2.5 py-1 text-xs font-medium text-[#1E5AA8] hover:bg-[#DBEAFE]/50 rounded-[6px]"
            >
              Edit
            </button>
          ) : null
        }
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editing ? 'Edit Tax Rate' : 'Add Tax Rate'}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="tax-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Tax Name <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="tax-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Standard VAT (18%)"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tax-code" className="block text-xs font-medium text-[#0F172A] mb-1">
                TRA Code <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="tax-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="VAT18"
                className="w-full h-9 px-2.5 text-sm font-mono uppercase border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label htmlFor="tax-rate" className="block text-xs font-medium text-[#0F172A] mb-1">
                Percentage (%)
              </label>
              <input
                id="tax-rate"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                className="w-full h-9 px-2.5 text-sm text-right tabular-nums border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-[#0F172A]">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="rounded border-[#E2E8F0]"
            />
            <span>Use as default tax rate on new invoices and bills</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-[#0F172A]">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="rounded border-[#E2E8F0]"
            />
            <span>Active</span>
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!name.trim() || !code.trim() || saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
            >
              {saveMutation.isPending ? 'Saving...' : 'Save Tax Rate'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
