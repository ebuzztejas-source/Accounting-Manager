import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { createContact, listContacts } from '../../api/contacts';
import type { Contact, ContactType } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { useListNewShortcut } from '../../lib/useListNewShortcut';

export function ContactsListPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'client' | 'supplier'>('client');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [name, setName] = useState('');
  const [tin, setTin] = useState('');
  const [vrn, setVrn] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);

  useListNewShortcut(() => setDrawerOpen(true), can('create_document'));

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [companyId, 'contacts', tab, debouncedSearch],
    queryFn: () => listContacts({ companyId: companyId || 'comp-mlima', type: tab, search: debouncedSearch, limit: 100 }),
    enabled: !!companyId,
  });

  const handleCreate = async () => {
    if (!name.trim() || !companyId) return;
    setSaving(true);
    try {
      const { contact: created, warnings } = await createContact(companyId, {
        type: tab as ContactType,
        name: name.trim(),
        tin: tin.trim() || '100-000-000',
        vrn: vrn.trim() || undefined,
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        creditLimit: '50000000.00',
      });
      await qc.invalidateQueries({ queryKey: [companyId, 'contacts'] });
      setDrawerOpen(false);
      setName('');
      setTin('');
      setVrn('');
      setPhone('');
      setEmail('');
      setAddress('');
      pushToast({ title: 'Contact created', message: created.name, variant: 'success' });
      warnings.forEach((w) => pushToast({ title: 'Warning', message: w, variant: 'warning' }));
    } catch (err) {
      pushToast({ title: 'Failed to create contact', message: err instanceof Error ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const columns: DataTableColumn<Contact>[] = [
    {
      key: 'name',
      header: 'Name',
      sortValue: (r) => r.name,
      render: (r) => <span className="font-medium text-[#1E5AA8]">{r.name}</span>,
    },
    {
      key: 'tin',
      header: 'TRA TIN',
      render: (r) => <span className="font-mono text-xs">{r.tin}</span>,
    },
    {
      key: 'phone',
      header: 'Phone',
      render: (r) => <span className="tabular-nums text-[#64748B]">{r.phone}</span>,
    },
    {
      key: 'email',
      header: 'Email',
      render: (r) => <span className="text-[#64748B]">{r.email}</span>,
    },
    {
      key: 'balance',
      header: tab === 'client' ? 'Receivable Balance' : 'Payable Balance',
      align: 'right',
      sortValue: (r) => Number(r.balance),
      render: (r) => <MoneyCell amount={r.balance} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Contacts"
        subtitle="Clients, employers, material suppliers, and subcontractors with TRA TINs"
        primaryAction={
          can('create_document') ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <Plus className="w-4 h-4" />
              New {tab === 'client' ? 'Client' : 'Supplier'}
            </button>
          ) : undefined
        }
      />

      <Tabs
        className="mb-4"
        activeTab={tab}
        onChange={(id) => setTab(id as 'client' | 'supplier')}
        tabs={[
          { id: 'client', label: 'Clients' },
          { id: 'supplier', label: 'Suppliers' },
        ]}
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search name, TIN, or email..." />

      <DataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        onRowClick={(r) => navigate(`/contacts/${r.id}`)}
        emptyTitle={`No ${tab}s found`}
        emptyDescription={`Add a ${tab} with their TRA TIN and contact details.`}
        emptyActionLabel={can('create_document') ? `Add ${tab}` : undefined}
        onEmptyAction={can('create_document') ? () => setDrawerOpen(true) : undefined}
      />

      <Drawer
        open={drawerOpen}
        title={`New ${tab === 'client' ? 'Client' : 'Supplier'}`}
        onClose={() => setDrawerOpen(false)}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="con-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Legal Name *
            </label>
            <input
              id="con-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="con-tin" className="block text-xs font-medium text-[#0F172A] mb-1">
                TRA TIN
              </label>
              <input
                id="con-tin"
                type="text"
                value={tin}
                onChange={(e) => setTin(e.target.value)}
                placeholder="100-123-456"
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label htmlFor="con-vrn" className="block text-xs font-medium text-[#0F172A] mb-1">
                VRN (Optional)
              </label>
              <input
                id="con-vrn"
                type="text"
                value={vrn}
                onChange={(e) => setVrn(e.target.value)}
                placeholder="40-001122-A"
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="con-phone" className="block text-xs font-medium text-[#0F172A] mb-1">
                Phone
              </label>
              <input
                id="con-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label htmlFor="con-email" className="block text-xs font-medium text-[#0F172A] mb-1">
                Email
              </label>
              <input
                id="con-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <div>
            <label htmlFor="con-addr" className="block text-xs font-medium text-[#0F172A] mb-1">
              Physical / Postal Address
            </label>
            <textarea
              id="con-addr"
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-2.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !name.trim()}
              onClick={handleCreate}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Create Contact'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
