import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listBankAccounts } from '../../api/banking';
import { listInvoices, recordPaymentReceived } from '../../api/sales';
import { uploadPendingReceipt } from '../../api/attachments';
import type { AttachmentItem, PaymentAllocation } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { AttachmentDropzone } from '../../components/AttachmentDropzone';
import { BankAccountPicker } from '../../components/BankAccountPicker';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ContactPicker } from '../../components/ContactPicker';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDeferredNavigate } from '../../components/useDeferredNavigate';
import { formatDate, TODAY_ISO } from '../../lib/dates';
import { cmpMoney, formatTZS, minMoney, subMoney, sumMoney } from '../../lib/money';

export function PaymentReceivedFormPage() {
  const [searchParams] = useSearchParams();
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId } = useAuth();
  const { pushToast } = useToast();

  const [clientId, setClientId] = useState(searchParams.get('clientId') ?? '');
  const [clientName, setClientName] = useState('');
  const [date, setDate] = useState(TODAY_ISO);
  const [bankAccountId, setBankAccountId] = useState('');
  const [method, setMethod] = useState<'bank_transfer' | 'cheque' | 'cash' | 'mobile_money'>('bank_transfer');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('0.00');
  const [allocMap, setAllocMap] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [attachment, setAttachment] = useState<AttachmentItem | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  const { data: banks = [] } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  useEffect(() => {
    if (banks.length > 0 && !bankAccountId) {
      setBankAccountId(banks[0].id);
    }
  }, [banks, bankAccountId]);

  const { data: invData } = useQuery({
    queryKey: ['open-invoices', companyId, clientId],
    queryFn: () => listInvoices({ companyId: companyId || 'comp-mlima', status: 'all', limit: 100 }),
    enabled: !!companyId && !!clientId,
  });

  const openInvoices = useMemo(
    () =>
      (invData?.items ?? []).filter(
        (i) =>
          i.clientId === clientId &&
          i.status !== 'draft' &&
          i.status !== 'void' &&
          cmpMoney(i.balanceDue, '0.00') > 0
      ),
    [invData, clientId]
  );

  useEffect(() => {
    if (openInvoices.length > 0 && !clientName) {
      setClientName(openInvoices[0].clientName);
    }
  }, [openInvoices, clientName]);

  const totalAllocated = useMemo(
    () => sumMoney(openInvoices.map((i) => allocMap[i.id] ?? '0.00')),
    [openInvoices, allocMap]
  );

  const remainingToAllocate = subMoney(amount, totalAllocated);

  const handlePayFull = (invoiceId: string, balanceDue: string) => {
    const nextMap = { ...allocMap, [invoiceId]: balanceDue };
    setAllocMap(nextMap);
    const nextSum = sumMoney(openInvoices.map((i) => nextMap[i.id] ?? '0.00'));
    if (cmpMoney(nextSum, amount) > 0) {
      setAmount(nextSum);
    }
    setDirty(true);
  };

  const handleSubmit = async () => {
    setFormError(null);
    if (!clientId || !bankAccountId) {
      setFormError(new Error('Client and deposit bank account are required.'));
      return;
    }
    if (cmpMoney(remainingToAllocate, '0.00') < 0) {
      setFormError(new Error('Allocated total cannot exceed payment amount received.'));
      return;
    }
    setSaving(true);
    try {
      const bank = banks.find((b) => b.id === bankAccountId);
      const allocations: PaymentAllocation[] = openInvoices
        .filter((i) => cmpMoney(allocMap[i.id] ?? '0.00', '0.00') > 0)
        .map((i) => ({
          documentId: i.id,
          documentNumber: i.number,
          documentDate: i.issueDate,
          totalAmount: i.total,
          balanceBefore: i.balanceDue,
          allocatedAmount: minMoney(allocMap[i.id] ?? '0.00', i.balanceDue),
        }));

      const saved = await recordPaymentReceived(companyId || 'comp-mlima', {
        clientId,
        clientName: clientName || openInvoices[0]?.clientName || 'Client',
        date,
        // backend payments.account_id references the GL accounts row, not bank_accounts
        bankAccountId: bank?.glAccountId ?? bankAccountId,
        bankAccountName: bank?.name ?? 'Bank',
        method,
        reference: reference || `TISS-${Date.now().toString().slice(-5)}`,
        amount,
        unallocatedAmount: remainingToAllocate,
        allocations,
        notes,
      });
      if (saved?.id && attachment?.file) {
        await uploadPendingReceipt('payment', saved.id, attachment).catch(() =>
          pushToast({ title: 'Payment saved', message: 'Document upload failed — attach it from the payments list.', variant: 'warning' }),
        );
      }
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['payments-received'] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({ title: 'Payment recorded', message: saved.number, variant: 'success' });
      deferredNavigate('/sales/payments');
    } catch (err) {
      setFormError(err);
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div>
      <UnsavedChangesGuard isDirty={dirty} />
      <PageHeader
        title="Record Payment Received"
        subtitle="Allocate a client payment against open invoices"
        backTo="/sales/payments"
        backLabel="Back to Payments Received"
        primaryAction={
          <button
            type="button"
            disabled={saving}
            onClick={() => setConfirmOpen(true)}
            className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            Post Payment
          </button>
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-5">
        <ContactPicker
          id="pay-client"
          label="Client"
          type="client"
          required
          value={clientId}
          onChange={(c) => {
            setClientId(c?.id ?? '');
            setClientName(c?.name ?? '');
            setAllocMap({});
            setDirty(true);
          }}
        />
        <DatePicker
          id="pay-date"
          label="Payment Date"
          required
          value={date}
          onChange={(v) => {
            setDate(v);
            setDirty(true);
          }}
        />
        <BankAccountPicker
          id="pay-bank"
          label="Deposit To Account"
          required
          value={bankAccountId}
          onChange={(v) => {
            setBankAccountId(v);
            setDirty(true);
          }}
        />

        <div>
          <label htmlFor="pay-method" className="block text-xs font-medium text-[#0F172A] mb-1">
            Method
          </label>
          <select
            id="pay-method"
            value={method}
            onChange={(e) => setMethod(e.target.value as typeof method)}
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          >
            <option value="bank_transfer">Bank Transfer (TISS / EFT)</option>
            <option value="cheque">Cheque</option>
            <option value="mobile_money">Mobile Money (M-Pesa / Tigo Pesa)</option>
            <option value="cash">Cash</option>
          </select>
        </div>

        <div>
          <label htmlFor="pay-ref" className="block text-xs font-medium text-[#0F172A] mb-1">
            Bank / Receipt Reference
          </label>
          <input
            id="pay-ref"
            type="text"
            value={reference}
            onChange={(e) => {
              setReference(e.target.value);
              setDirty(true);
            }}
            placeholder="e.g., TISS-BOT-88120"
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          />
        </div>

        <div>
          <label htmlFor="pay-amount" className="block text-xs font-medium text-[#0F172A] mb-1">
            Amount Received (TZS) *
          </label>
          <MoneyInput
            id="pay-amount"
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setDirty(true);
            }}
          />
        </div>
      </div>

      {/* Open invoices allocation table */}
      <div className="card-surface overflow-hidden mb-5">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <h2 className="text-sm font-semibold text-[#0F172A]">Open Client Invoices</h2>
          <div className="text-xs flex items-center gap-4">
            <span className="text-[#64748B]">
              Allocated: <strong className="text-[#0F172A] tabular-nums">{formatTZS(totalAllocated)}</strong>
            </span>
            <span className={cmpMoney(remainingToAllocate, '0.00') < 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#15803D] font-semibold'}>
              Remaining to allocate: <span className="tabular-nums">{formatTZS(remainingToAllocate)}</span>
            </span>
          </div>
        </div>

        {!clientId ? (
          <div className="p-6 text-sm text-[#64748B]">Select a client above to load open invoices.</div>
        ) : openInvoices.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">This client has no unpaid posted invoices.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Invoice #</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Due Date</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Invoice Total</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Balance Due</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B] w-44">Allocate Amount</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B] w-24">Shortcut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {openInvoices.map((inv) => (
                  <tr key={inv.id} className="h-[44px] hover:bg-[#F1F5F9]">
                    <td className="px-3.5 py-2 font-medium text-[#1E5AA8]">{inv.number}</td>
                    <td className="px-3.5 py-2 tabular-nums text-[#64748B]">{formatDate(inv.dueDate)}</td>
                    <td className="px-3.5 py-2 text-right"><MoneyCell amount={inv.total} /></td>
                    <td className="px-3.5 py-2 text-right font-medium"><MoneyCell amount={inv.balanceDue} /></td>
                    <td className="px-3.5 py-2">
                      <MoneyInput
                        ariaLabel={`Allocate to ${inv.number}`}
                        value={allocMap[inv.id] ?? '0.00'}
                        onChange={(val) => {
                          setAllocMap((prev) => ({ ...prev, [inv.id]: minMoney(val, inv.balanceDue) }));
                          setDirty(true);
                        }}
                      />
                    </td>
                    <td className="px-3.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handlePayFull(inv.id, inv.balanceDue)}
                        className="text-xs font-medium text-[#1E5AA8] hover:underline whitespace-nowrap"
                      >
                        Pay full
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card-surface p-4">
        <AttachmentDropzone
          label="Supporting Document (receipt / remittance / cheque scan)"
          value={attachment}
          onChange={(a) => {
            setAttachment(a);
            setDirty(true);
          }}
        />
      </div>

      <div className="card-surface p-4 mt-4">
        <label htmlFor="pay-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
          Notes
        </label>
        <textarea
          id="pay-notes"
          rows={2}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setDirty(true);
          }}
          className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
        />
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Post payment received?"
        description="This will update the selected invoices and increase your deposit bank account ledger balance."
        confirmLabel="Post Payment"
        loading={saving}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
