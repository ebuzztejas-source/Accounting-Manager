import { addMoney, cmpMoney, isPositiveMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest, ApiClientError, isModuleMocked } from './client';
import { uploadPendingReceipt } from './attachments';
import { billViewToBill, lineItemToBackendItem, type BackendBillView } from './mappers';
import { assertPermission, mockDelay, paginateKeyset, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { Bill, DocumentStatus, LineItem, PaginationMeta, PaymentMade } from './types';

function billBody(p: Partial<Bill>): Record<string, unknown> {
  return {
    contactId: p.supplierId || null,
    supplierBillNo: p.supplierBillNumber || null,
    projectId: p.projectId || null,
    siteId: p.siteId || null,
    billDate: p.issueDate || null,
    dueDate: p.dueDate || null,
    currency: p.currency || 'TZS',
    exchangeRate: '1',
    notes: p.notes || null,
    terms: p.terms || null,
    items: (p.lineItems ?? []).map((li: LineItem) => ({
      ...lineItemToBackendItem(li),
      expenseAccountId: (li as LineItem & { expenseAccountId?: string }).expenseAccountId ?? null,
    })),
  };
}

interface BackendPaymentView {
  id: string; companyId: string; number: string; direction: string;
  contactId: string; contactName?: string | null;
  accountId: string; accountName?: string | null;
  paymentDate: string; amount: string; method: string;
  reference: string | null; notes: string | null; status?: string;
  allocations?: { invoiceId: string | null; billId: string | null; invoiceNumber?: string | null; billNumber?: string | null; amount: string }[];
}

const PAY_METHOD_MAP: Record<string, PaymentMade['method']> = {
  cash: 'cash', bank: 'bank_transfer', bank_transfer: 'bank_transfer',
  cheque: 'cheque', mobile_money: 'mobile_money',
};

function paymentViewToMade(v: BackendPaymentView): PaymentMade {
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.number,
    supplierId: v.contactId,
    supplierName: v.contactName ?? '',
    date: v.paymentDate,
    bankAccountId: v.accountId,
    bankAccountName: v.accountName ?? '',
    method: PAY_METHOD_MAP[v.method] ?? 'bank_transfer',
    reference: v.reference ?? '',
    amount: v.amount,
    unallocatedAmount: '0.00',
    allocations: (v.allocations ?? []).map((a) => ({
      documentId: a.billId ?? a.invoiceId ?? '',
      documentNumber: a.billNumber ?? a.invoiceNumber ?? '',
      documentDate: '',
      totalAmount: '0.00',
      balanceBefore: '0.00',
      allocatedAmount: a.amount,
    })),
    notes: v.notes ?? '',
    status: v.status === 'void' ? 'void' : 'posted',
  };
}

export interface ListBillsParams {
  companyId: string;
  status?: string;
  search?: string;
  projectId?: string;
  from?: string;
  to?: string;
  cursor?: string | null;
  limit?: number;
}

export async function listBills(params: ListBillsParams): Promise<{ items: Bill[]; meta: PaginationMeta }> {
  const statusParam = params.status && params.status !== 'all' ? `status=${params.status}&` : '';
  let dateParam = '';
  if (params.from) dateParam += `&from=${encodeURIComponent(params.from)}`;
  if (params.to) dateParam += `&to=${encodeURIComponent(params.to)}`;
  const res = await apiRequest<Bill[]>({
    method: 'GET',
    url: `/api/v1/bills?${statusParam}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      dateParam +
      `&limit=${params.limit ?? 50}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendBillView[]).map(billViewToBill),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.bills.filter((b) => b.companyId === params.companyId);
      if (params.status && params.status !== 'all') list = list.filter((b) => b.status === params.status);
      if (params.projectId) list = list.filter((b) => b.projectId === params.projectId);
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        list = list.filter(
          (b) =>
            b.number.toLowerCase().includes(q) ||
            b.supplierName.toLowerCase().includes(q) ||
            b.supplierBillNumber.toLowerCase().includes(q)
        );
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 15);
      return { data: paged.items, meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total } };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getBill(id: string): Promise<Bill> {
  const res = await apiRequest<Bill>({
    method: 'GET',
    url: `/api/v1/bills/${id}`,
    mapResponse: (data) => billViewToBill(data as BackendBillView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.bills.find((b) => b.id === id);
      if (!found) throwNotFound('Bill', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export function checkDuplicateSupplierBillNumber(
  companyId: string,
  supplierId: string,
  supplierBillNumber: string,
  excludeBillId?: string
): Bill | undefined {
  const trimmed = supplierBillNumber.trim().toLowerCase();
  if (!trimmed || !supplierId) return undefined;
  return mockDb.bills.find(
    (b) =>
      b.companyId === companyId &&
      b.supplierId === supplierId &&
      b.id !== excludeBillId &&
      b.status !== 'void' &&
      b.supplierBillNumber.trim().toLowerCase() === trimmed
  );
}

export async function saveBill(
  companyId: string,
  payload: Partial<Bill> & { id?: string; postNow?: boolean }
): Promise<Bill> {
  const res = await apiRequest<Bill>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/bills/${payload.id}` : '/api/v1/bills',
    body: payload,
    mapRequest: (b) => billBody(b as Partial<Bill>),
    mapResponse: (data) => billViewToBill(data as BackendBillView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, payload.postNow ? 'post_document' : 'create_document', requestId);
      if (!payload.receiptAttachment) {
        throwValidationError('A supplier receipt or tax invoice scan is required to save a bill.', requestId, {
          receiptAttachment: 'Required receipt upload missing',
        });
      }
      const lineItems = payload.lineItems ?? [];
      if (lineItems.length === 0) throwValidationError('At least one line item is required', requestId);
      const subtotal = sumMoney(lineItems.map((l) => l.lineSubtotal));
      const vatTotal = sumMoney(lineItems.map((l) => l.vatAmount));
      const total = sumMoney(lineItems.map((l) => l.lineTotal));

      if (payload.id) {
        const idx = mockDb.bills.findIndex((b) => b.id === payload.id);
        if (idx < 0) throwNotFound('Bill', payload.id, requestId);
        const existing = mockDb.bills[idx];
        const nextStatus: DocumentStatus = payload.postNow ? 'posted' : existing.status;
        const paidAmount = existing.paidAmount || '0.00';
        const updated: Bill = {
          ...existing,
          ...payload,
          lineItems,
          subtotal,
          vatTotal,
          total,
          paidAmount,
          balanceDue: subMoney(total, paidAmount),
          status: nextStatus,
          timeline: [
            ...existing.timeline,
            { id: `tl-${Date.now()}`, label: payload.postNow ? 'Posted bill' : 'Updated draft', timestamp: new Date().toISOString(), actor: 'Current User' },
          ],
        };
        mockDb.bills[idx] = updated;
        return { data: updated };
      }

      const status: DocumentStatus = payload.postNow ? 'posted' : 'draft';
      const created: Bill = {
        id: `bill-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'bill'),
        supplierBillNumber: payload.supplierBillNumber ?? '',
        supplierId: payload.supplierId ?? '',
        supplierName: payload.supplierName ?? '',
        projectId: payload.projectId ?? '',
        projectName: payload.projectName ?? '',
        siteId: payload.siteId,
        siteName: payload.siteName,
        issueDate: payload.issueDate ?? '2026-12-04',
        dueDate: payload.dueDate ?? '2027-01-03',
        currency: payload.currency ?? 'TZS',
        status,
        lineItems,
        subtotal,
        vatTotal,
        total,
        paidAmount: '0.00',
        balanceDue: total,
        notes: payload.notes ?? '',
        terms: payload.terms ?? '',
        receiptAttachment: payload.receiptAttachment,
        attachments: payload.attachments ?? [],
        timeline: [{ id: `tl-${Date.now()}`, label: status === 'posted' ? 'Recorded & posted' : 'Saved draft', timestamp: new Date().toISOString(), actor: 'Current User' }],
      };
      mockDb.bills.unshift(created);
      return { data: created };
    },
  });
  const saved = res.data;
  if (saved?.id) {
    await uploadPendingReceipt('bill', saved.id, payload.receiptAttachment);
  }
  if (payload.postNow && !isModuleMocked('bills') && saved?.id && saved.status === 'draft') {
    const posted = await apiRequest<Bill>({
      method: 'POST',
      url: `/api/v1/bills/${saved.id}/post`,
      mapResponse: (data) => billViewToBill(data as BackendBillView),
    });
    return posted.data;
  }
  return saved;
}

export async function voidBill(id: string, reason: string): Promise<Bill> {
  const res = await apiRequest<Bill>({
    method: 'POST',
    url: `/api/v1/bills/${id}/void`,
    body: { reason },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'void_document', requestId);
      const b = mockDb.bills.find((item) => item.id === id);
      if (!b) throwNotFound('Bill', id, requestId);
      b.status = 'void';
      b.balanceDue = '0.00';
      b.voidReason = reason;
      b.timeline.push({ id: `tl-v-${Date.now()}`, label: 'Cancelled', timestamp: new Date().toISOString(), actor: 'Current User', detail: reason });
      appendAuditLog({
        companyId: b.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Bill',
        recordId: b.id,
        recordLabel: b.number,
        action: 'void',
        summary: `Cancelled bill ${b.number}: ${reason}`,
        changes: [{ field: 'status', before: 'posted', after: 'void' }],
      });
      return { data: { ...b } };
    },
  });
  return res.data;
}

export async function deleteBill(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/bills/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.bills.findIndex((item) => item.id === id);
      if (idx < 0) throwNotFound('Bill', id, requestId);
      if (mockDb.bills[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft bills can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.bills.splice(idx, 1);
      return { data: null };
    },
  });
}

export interface BillImportRow {
  contactId: string;
  supplierBillNo?: string;
  projectId?: string;
  siteId?: string;
  billDate: string;
  dueDate?: string;
  notes?: string;
  expenseAccountId?: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
}

/** CSV import creates draft bills — the user reviews and posts them manually. */
export async function importBillDraft(row: BillImportRow): Promise<{ id: string; number: string }> {
  const res = await apiRequest<{ id: string; number: string }>({
    method: 'POST',
    url: '/api/v1/bills',
    body: {
      contactId: row.contactId,
      supplierBillNo: row.supplierBillNo || null,
      projectId: row.projectId || null,
      siteId: row.siteId || null,
      billDate: row.billDate,
      dueDate: row.dueDate || row.billDate,
      currency: 'TZS',
      exchangeRate: '1',
      notes: row.notes || null,
      items: [
        {
          description: row.description,
          quantity: row.quantity,
          unit: null,
          unitPrice: row.unitPrice,
          taxRate: row.taxRate,
          expenseAccountId: row.expenseAccountId || null,
        },
      ],
    },
  });
  return res.data;
}

export async function listPaymentsMade(companyId: string, year?: number): Promise<PaymentMade[]> {
  const res = await apiRequest<PaymentMade[]>({
    method: 'GET',
    url: `/api/v1/payments?direction=paid&limit=100` + (year ? `&year=${year}` : ''),
    mapResponse: (data) => (data as BackendPaymentView[]).map(paymentViewToMade),
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.paymentsMade.filter((p) => p.companyId === companyId) };
    },
  });
  return res.data;
}

export async function recordPaymentMade(
  companyId: string,
  payload: Omit<PaymentMade, 'id' | 'companyId' | 'number'>
): Promise<PaymentMade> {
  const res = await apiRequest<PaymentMade>({
    method: 'POST',
    url: '/api/v1/payments',
    body: payload,
    mapRequest: (b) => {
      const p = b as Omit<PaymentMade, 'id' | 'companyId' | 'number'>;
      return {
        direction: 'paid',
        contactId: p.supplierId || null,
        accountId: p.bankAccountId || null,
        paymentDate: p.date || null,
        amount: p.amount,
        method: p.method === 'bank_transfer' ? 'bank' : p.method,
        reference: p.reference || null,
        notes: p.notes || null,
        allocations: (p.allocations ?? [])
          .filter((a) => isPositiveMoney(a.allocatedAmount))
          .map((a) => ({ billId: a.documentId, amount: a.allocatedAmount })),
      };
    },
    mapResponse: (data) => paymentViewToMade(data as BackendPaymentView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'post_document', requestId);
      if (!isPositiveMoney(payload.amount)) {
        throwValidationError('Payment amount must be greater than zero', requestId);
      }
      const created: PaymentMade = {
        ...payload,
        id: `pm-${Date.now()}`,
        companyId,
        number: `PM-2026-${String(mockDb.paymentsMade.length + 1).padStart(3, '0')}`,
      };
      for (const alloc of payload.allocations) {
        if (isPositiveMoney(alloc.allocatedAmount)) {
          const bill = mockDb.bills.find((b) => b.id === alloc.documentId);
          if (bill) {
            bill.paidAmount = addMoney(bill.paidAmount, alloc.allocatedAmount);
            bill.balanceDue = subMoney(bill.total, bill.paidAmount);
            bill.status = cmpMoney(bill.balanceDue, '0.00') <= 0 ? 'paid' : 'partially_paid';
            bill.timeline.push({
              id: `tl-pm-${Date.now()}`,
              label: `Payment ${created.number} settled`,
              timestamp: new Date().toISOString(),
              actor: 'Current User',
              detail: `TSh ${alloc.allocatedAmount}`,
            });
          }
        }
      }
      mockDb.paymentsMade.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}
