import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listBankAccounts } from '../../api/banking';
import { listBills, recordPaymentMade } from '../../api/purchases';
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

export function PaymentMadeFormPage() {
  const [searchParams] = useSearchParams();
  const deferredNavigate = useDeferredNavigate();
  const qc = useQueryClient();
  const { companyId } = useAuth();
  const { pushToast } = useToast();

  const [supplierId, setSupplierId] = useState(searchParams.get('supplierId') ?? '');
  const [supplierName, setSupplierName] = useState('');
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

  const { data: billData } = useQuery({
    queryKey: ['open-bills', companyId, supplierId],
    queryFn: () => listBills({ companyId: companyId || 'comp-mlima', status: 'all', limit: 100 }),
    enabled: !!companyId && !!supplierId,
  });

  const openBills = useMemo(
    () =>
      (billData?.items ?? []).filter(
        (b) =>
          b.supplierId === supplierId &&
          b.status !== 'draft' &&
          b.status !== 'void' &&
          cmpMoney(b.balanceDue, '0.00') > 0
      ),
    [billData, supplierId]
  );

  const draftBillCount = useMemo(
    () =>
      (billData?.items ?? []).filter(
        (b) => b.supplierId === supplierId && b.status === 'draft'
      ).length,
    [billData, supplierId]
  );

  useEffect(() => {
    if (openBills.length > 0 && !supplierName) {
      setSupplierName(openBills[0].supplierName);
    }
  }, [openBills, supplierName]);

  const totalAllocated = useMemo(
    () => sumMoney(openBills.map((b) => allocMap[b.id] ?? '0.00')),
    [openBills, allocMap]
  );
  const remaining = subMoney(amount, totalAllocated);

  const handlePayFull = (billId: string, balanceDue: string) => {
    const nextMap = { ...allocMap, [billId]: balanceDue };
    setAllocMap(nextMap);
    const nextSum = sumMoney(openBills.map((b) => nextMap[b.id] ?? '0.00'));
    if (cmpMoney(nextSum, amount) > 0) setAmount(nextSum);
    setDirty(true);
  };

  const handleSubmit = async () => {
    setFormError(null);
    if (!supplierId || !bankAccountId) {
      setFormError(new Error('Supplier and payment bank account are required.'));
      return;
    }
    if (cmpMoney(remaining, '0.00') < 0) {
      setFormError(new Error('Allocated total cannot exceed payment amount.'));
      return;
    }
    if (!openBills.some((b) => cmpMoney(allocMap[b.id] ?? '0.00', '0.00') > 0)) {
      setFormError(
        new Error('Allocate the payment to at least one bill — enter an amount in "Allocate Amount" or click "Pay full".')
      );
      return;
    }
    setSaving(true);
    try {
      const bank = banks.find((b) => b.id === bankAccountId);
      const allocations: PaymentAllocation[] = openBills
        .filter((b) => cmpMoney(allocMap[b.id] ?? '0.00', '0.00') > 0)
        .map((b) => ({
          documentId: b.id,
          documentNumber: b.number,
          documentDate: b.issueDate,
          totalAmount: b.total,
          balanceBefore: b.balanceDue,
          allocatedAmount: minMoney(allocMap[b.id] ?? '0.00', b.balanceDue),
        }));

      const saved = await recordPaymentMade(companyId || 'comp-mlima', {
        supplierId,
        supplierName: supplierName || openBills[0]?.supplierName || 'Supplier',
        date,
        // backend payments.account_id references the GL accounts row, not bank_accounts
        bankAccountId: bank?.glAccountId ?? bankAccountId,
        bankAccountName: bank?.name ?? 'Bank',
        method,
        reference: reference || `EFT-${Date.now().toString().slice(-5)}`,
        amount,
        unallocatedAmount: remaining,
        allocations,
        notes,
      });
      if (saved?.id && attachment?.file) {
        await uploadPendingReceipt('payment', saved.id, attachment).catch(() =>
          pushToast({ title: 'Payment saved', message: 'Document upload failed — attach it from the payments list.', variant: 'warning' }),
        );
      }
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['payments-made'] });
      await qc.invalidateQueries({ queryKey: ['bills'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({ title: 'Supplier payment posted', message: saved.number, variant: 'success' });
      deferredNavigate('/purchases/payments');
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
        title="Record Payment Made"
        subtitle="Settle open supplier bills from a bank or cash account"
        backTo="/purchases/payments"
        backLabel="Back to Payments Made"
        primaryAction={
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              const hasAllocation = openBills.some((b) =>
                cmpMoney(allocMap[b.id] ?? '0.00', '0.00') > 0
              );
              if (!hasAllocation) {
                setFormError(
                  new Error(
                    'Allocate the payment to at least one bill — enter an amount in "Allocate Amount" or click "Pay full".'
                  )
                );
                return;
              }
              setConfirmOpen(true);
            }}
            className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            Post Payment
          </button>
        }
      />

      {formError ? <ErrorBanner error={formError} className="mb-4" /> : null}

      <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-5">
        <ContactPicker
          id="pm-supplier"
          label="Supplier"
          type="supplier"
          required
          value={supplierId}
          onChange={(c) => {
            setSupplierId(c?.id ?? '');
            setSupplierName(c?.name ?? '');
            setAllocMap({});
            setDirty(true);
          }}
        />
        <DatePicker
          id="pm-date"
          label="Payment Date"
          required
          value={date}
          onChange={(v) => {
            setDate(v);
            setDirty(true);
          }}
        />
        <BankAccountPicker
          id="pm-bank"
          label="Paid From Account"
          required
          value={bankAccountId}
          onChange={(v) => {
            setBankAccountId(v);
            setDirty(true);
          }}
        />

        <div>
          <label htmlFor="pm-method" className="block text-xs font-medium text-[#0F172A] mb-1">
            Method
          </label>
          <select
            id="pm-method"
            value={method}
            onChange={(e) => setMethod(e.target.value as typeof method)}
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          >
            <option value="bank_transfer">Bank Transfer (EFT / TISS)</option>
            <option value="cheque">Cheque</option>
            <option value="mobile_money">Mobile Money</option>
            <option value="cash">Cash</option>
          </select>
        </div>

        <div>
          <label htmlFor="pm-ref" className="block text-xs font-medium text-[#0F172A] mb-1">
            EFT / Cheque Reference
          </label>
          <input
            id="pm-ref"
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g., CRDB-EFT-99201"
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          />
        </div>

        <div>
          <label htmlFor="pm-amount" className="block text-xs font-medium text-[#0F172A] mb-1">
            Amount Paid (TZS) *
          </label>
          <MoneyInput
            id="pm-amount"
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setDirty(true);
            }}
          />
        </div>
      </div>

      <div className="card-surface overflow-hidden mb-5">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <h2 className="text-sm font-semibold text-[#0F172A]">Open Supplier Bills</h2>
          <div className="text-xs flex items-center gap-4">
            <span className="text-[#64748B]">
              Allocated: <strong className="text-[#0F172A] tabular-nums">{formatTZS(totalAllocated)}</strong>
            </span>
            <span className={cmpMoney(remaining, '0.00') < 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#15803D] font-semibold'}>
              Remaining to allocate: <span className="tabular-nums">{formatTZS(remaining)}</span>
            </span>
          </div>
        </div>

        {!supplierId ? (
          <div className="p-6 text-sm text-[#64748B]">Select a supplier above to load unpaid bills.</div>
        ) : openBills.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">
            <p>No open unpaid bills for this supplier.</p>
            {draftBillCount > 0 && (
              <p className="mt-1 text-[#B45309]">
                {draftBillCount} draft bill{draftBillCount === 1 ? '' : 's'} exist
                {draftBillCount === 1 ? 's' : ''} — open the bill and click
                Post Bill before it can be paid.
              </p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Bill #</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Supplier Ref</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Due Date</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Balance Due</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B] w-44">Allocate Amount</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B] w-24">Shortcut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {openBills.map((b) => (
                  <tr key={b.id} className="h-[44px] hover:bg-[#F1F5F9]">
                    <td className="px-3.5 py-2 font-medium text-[#1E5AA8]">{b.number}</td>
                    <td className="px-3.5 py-2 font-mono text-xs text-[#64748B]">{b.supplierBillNumber}</td>
                    <td className="px-3.5 py-2 tabular-nums text-[#64748B]">{formatDate(b.dueDate)}</td>
                    <td className="px-3.5 py-2 text-right font-medium"><MoneyCell amount={b.balanceDue} /></td>
                    <td className="px-3.5 py-2">
                      <MoneyInput
                        ariaLabel={`Allocate to ${b.number}`}
                        value={allocMap[b.id] ?? '0.00'}
                        onChange={(val) => {
                          setAllocMap((prev) => ({ ...prev, [b.id]: minMoney(val, b.balanceDue) }));
                          setDirty(true);
                        }}
                      />
                    </td>
                    <td className="px-3.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handlePayFull(b.id, b.balanceDue)}
                        className="text-xs font-medium text-[#1E5AA8] hover:underline"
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
        <label htmlFor="pm-notes" className="block text-xs font-medium text-[#0F172A] mb-1">
          Notes
        </label>
        <textarea
          id="pm-notes"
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
        title="Post supplier payment?"
        description="This settles the allocated supplier bills and reduces your selected bank balance."
        confirmLabel="Post Payment"
        loading={saving}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
