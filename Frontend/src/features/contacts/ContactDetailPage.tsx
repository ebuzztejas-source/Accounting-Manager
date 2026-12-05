import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLedgerStatement } from '../../api/accounting';
import { addContactNote, getContact } from '../../api/contacts';
import { listBills } from '../../api/purchases';
import { listInvoices } from '../../api/sales';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusChip } from '../../components/StatusChip';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

export function ContactDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { companyId, user } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'documents' | 'statement' | 'details' | 'notes'>('documents');
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const { data: contact, isLoading, error, refetch } = useQuery({
    queryKey: ['contact', id],
    queryFn: () => getContact(id!),
    enabled: !!id,
  });

  const isClient = contact?.type === 'client';

  const { data: invData } = useQuery({
    queryKey: ['contact-invoices', companyId, id],
    queryFn: () => listInvoices({ companyId: companyId || 'comp-mlima', limit: 100 }),
    enabled: !!companyId && isClient,
  });

  const { data: billData } = useQuery({
    queryKey: ['contact-bills', companyId, id],
    queryFn: () => listBills({ companyId: companyId || 'comp-mlima', limit: 100 }),
    enabled: !!companyId && contact?.type === 'supplier',
  });

  const { data: ledger } = useQuery({
    queryKey: ['contact-ledger', companyId, id, contact?.type],
    queryFn: () =>
      getLedgerStatement({
        companyId: companyId || 'comp-mlima',
        entityType: contact?.type === 'supplier' ? 'supplier' : 'client',
        entityId: id!,
      }),
    enabled: !!companyId && !!contact && tab === 'statement',
  });

  const docs = isClient
    ? (invData?.items ?? []).filter((i) => i.clientId === id)
    : (billData?.items ?? []).filter((b) => b.supplierId === id);

  const handleAddNote = async () => {
    if (!noteText.trim() || !id) return;
    setSavingNote(true);
    try {
      await addContactNote(id, noteText.trim(), user.name);
      setNoteText('');
      await qc.invalidateQueries({ queryKey: ['contact', id] });
      pushToast({ title: 'Note added', variant: 'success' });
    } finally {
      setSavingNote(false);
    }
  };

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (error || !contact) return <ErrorBanner error={error ?? new Error('Contact not found')} onRetry={() => refetch()} />;

  return (
    <div>
      <PageHeader
        title={contact.name}
        subtitle={`${contact.type === 'client' ? 'Client' : 'Supplier'} · TIN ${contact.tin}${contact.vrn ? ` · VRN ${contact.vrn}` : ''}`}
        backTo="/contacts"
        backLabel="Back to Contacts"
        primaryAction={
          <button
            type="button"
            onClick={() =>
              navigate(
                isClient ? `/sales/payments/new?clientId=${contact.id}` : `/purchases/payments/new?supplierId=${contact.id}`
              )
            }
            className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            {isClient ? 'Receive Payment' : 'Pay Supplier'}
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <KpiCard
          label={isClient ? 'Outstanding Receivable' : 'Outstanding Payable'}
          value={contact.balance}
          helperText="Current open balance"
        />
        <KpiCard label="Credit Limit" value={contact.creditLimit} helperText="Approved trading limit" />
        <div className="card-surface p-4 flex flex-col justify-between">
          <div className="text-xs font-medium text-[#64748B]">Documents Count</div>
          <div className="text-lg font-semibold text-[#0F172A] tabular-nums mt-1.5">{docs.length}</div>
          <div className="text-xs text-[#64748B] mt-2">Invoices / Bills on file</div>
        </div>
      </div>

      <Tabs
        className="mb-4"
        activeTab={tab}
        onChange={(t) => setTab(t as typeof tab)}
        tabs={[
          { id: 'documents', label: 'Documents', count: docs.length },
          { id: 'statement', label: 'Statement' },
          { id: 'details', label: 'Details' },
          { id: 'notes', label: 'Notes', count: contact.notes.length },
        ]}
      />

      {tab === 'documents' && (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Number</th>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Project</th>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Issue Date</th>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Status</th>
                  <th scope="col" className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Total</th>
                  <th scope="col" className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Balance Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {docs.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => navigate(isClient ? `/sales/invoices/${d.id}` : `/purchases/bills/${d.id}`)}
                    className="h-[40px] hover:bg-[#F1F5F9] cursor-pointer"
                  >
                    <td className="px-3.5 py-2 font-medium text-[#1E5AA8]">{d.number}</td>
                    <td className="px-3.5 py-2">{d.projectName}</td>
                    <td className="px-3.5 py-2 tabular-nums text-[#64748B]">{formatDate(d.issueDate)}</td>
                    <td className="px-3.5 py-2"><StatusChip status={d.status} /></td>
                    <td className="px-3.5 py-2 text-right"><MoneyCell amount={d.total} /></td>
                    <td className="px-3.5 py-2 text-right font-semibold"><MoneyCell amount={d.balanceDue} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'statement' && (
        <div className="card-surface overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-[#E2E8F0] flex justify-between text-xs">
            <span>Opening Balance: <strong className="tabular-nums">{formatTZS(ledger?.openingBalance ?? '0.00')}</strong></span>
            <span>Closing Balance: <strong className="tabular-nums">{formatTZS(ledger?.closingBalance ?? '0.00')}</strong></span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Date</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Source</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Description</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Debit</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Credit</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(ledger?.rows ?? []).map((r) => (
                  <tr key={r.id} className="h-[40px] hover:bg-[#F1F5F9]">
                    <td className="px-3.5 py-2 tabular-nums whitespace-nowrap">{formatDate(r.date)}</td>
                    <td className="px-3.5 py-2 font-medium text-[#1E5AA8]">{r.sourceNumber}</td>
                    <td className="px-3.5 py-2">{r.description}</td>
                    <td className="px-3.5 py-2 text-right"><MoneyCell amount={r.debit} /></td>
                    <td className="px-3.5 py-2 text-right"><MoneyCell amount={r.credit} /></td>
                    <td className="px-3.5 py-2 text-right font-semibold"><MoneyCell amount={r.runningBalance} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'details' && (
        <div className="card-surface p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div><div className="text-xs text-[#64748B]">Legal Name</div><div className="font-medium mt-0.5">{contact.name}</div></div>
          <div><div className="text-xs text-[#64748B]">TRA TIN / VRN</div><div className="font-mono mt-0.5">{contact.tin} / {contact.vrn ?? '—'}</div></div>
          <div><div className="text-xs text-[#64748B]">Phone</div><div className="mt-0.5">{contact.phone}</div></div>
          <div><div className="text-xs text-[#64748B]">Email</div><div className="mt-0.5">{contact.email}</div></div>
          <div className="sm:col-span-2"><div className="text-xs text-[#64748B]">Address</div><div className="mt-0.5">{contact.address}</div></div>
        </div>
      )}

      {tab === 'notes' && (
        <div className="card-surface p-5 space-y-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Add an internal commercial or compliance note..."
              className="flex-1 h-9 px-3 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
            <button
              type="button"
              disabled={savingNote || !noteText.trim()}
              onClick={handleAddNote}
              className="px-4 h-9 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px] disabled:opacity-60"
            >
              Add Note
            </button>
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {contact.notes.length === 0 ? (
              <p className="text-sm text-[#64748B]">No notes recorded for this contact.</p>
            ) : (
              contact.notes.map((n) => (
                <div key={n.id} className="py-2.5">
                  <div className="text-sm text-[#0F172A]">{n.text}</div>
                  <div className="text-xs text-[#64748B] mt-0.5">{n.author} · {formatDate(n.createdAt)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
