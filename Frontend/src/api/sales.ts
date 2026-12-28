import { addMoney, cmpMoney, isPositiveMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest, ApiClientError, isModuleMocked } from './client';
import { uploadPendingAttachments, uploadPendingReceipt } from './attachments';
import {
  invoiceViewToInvoice,
  lineItemToBackendItem,
  quotationViewToQuotation,
  type BackendInvoiceView,
  type BackendQuotationView,
} from './mappers';
import { assertPermission, mockDelay, paginateKeyset, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { DocumentStatus, Invoice, LineItem, PaginationMeta, PaymentReceived, Quotation } from './types';

function docItemsToBackend(lineItems: LineItem[] | undefined) {
  return (lineItems ?? []).map((li) => lineItemToBackendItem(li));
}

function quotationBody(p: Partial<Quotation>): Record<string, unknown> {
  const body: Record<string, unknown> = {
    contactId: p.clientId || null,
    projectId: p.projectId || null,
    siteId: p.siteId || null,
    issueDate: p.issueDate || null,
    validUntil: p.validUntil || null,
    currency: p.currency || 'TZS',
    exchangeRate: '1',
    notes: p.notes || null,
    terms: p.terms || null,
    items: docItemsToBackend(p.lineItems),
  };
  return body;
}

function invoiceBody(p: Partial<Invoice>): Record<string, unknown> {
  return {
    ...quotationBody(p as Partial<Quotation>),
    dueDate: p.dueDate || null,
  };
}

interface BackendPaymentView {
  id: string; companyId: string; number: string; direction: string;
  contactId: string; contactName?: string | null;
  accountId: string; accountName?: string | null; accountCode?: string | null;
  paymentDate: string; amount: string; method: string;
  reference: string | null; notes: string | null; status: string;
  allocations?: { id: string; invoiceId: string | null; billId: string | null; invoiceNumber?: string | null; billNumber?: string | null; amount: string }[];
}

const PAY_METHOD_MAP: Record<string, PaymentReceived['method']> = {
  cash: 'cash', bank: 'bank_transfer', bank_transfer: 'bank_transfer',
  cheque: 'cheque', mobile_money: 'mobile_money',
};

function paymentViewToReceived(v: BackendPaymentView): PaymentReceived {
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.number,
    clientId: v.contactId,
    clientName: v.contactName ?? '',
    date: v.paymentDate,
    bankAccountId: v.accountId,
    bankAccountName: v.accountName ?? '',
    method: PAY_METHOD_MAP[v.method] ?? 'bank_transfer',
    reference: v.reference ?? '',
    amount: v.amount,
    unallocatedAmount: '0.00',
    allocations: (v.allocations ?? []).map((a) => ({
      documentId: a.invoiceId ?? a.billId ?? '',
      documentNumber: a.invoiceNumber ?? a.billNumber ?? '',
      documentDate: '',
      totalAmount: '0.00',
      balanceBefore: '0.00',
      allocatedAmount: a.amount,
    })),
    notes: v.notes ?? '',
    status: v.status === 'void' ? 'void' : 'posted',
  };
}

export interface ListSalesParams {
  companyId: string;
  status?: string;
  search?: string;
  projectId?: string;
  from?: string;
  to?: string;
  year?: number;
  cursor?: string | null;
  limit?: number;
}

function dateRangeParams(params: { from?: string; to?: string }): string {
  let out = '';
  if (params.from) out += `&from=${encodeURIComponent(params.from)}`;
  if (params.to) out += `&to=${encodeURIComponent(params.to)}`;
  return out;
}

export async function listQuotations(params: ListSalesParams): Promise<{ items: Quotation[]; meta: PaginationMeta }> {
  const statusParam = params.status && params.status !== 'all' ? `status=${params.status}&` : '';
  const yearParam = params.year ? `&year=${params.year}` : '';
  const res = await apiRequest<Quotation[]>({
    method: 'GET',
    url:
      `/api/v1/quotations?${statusParam}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      yearParam +
      `&limit=${params.limit ?? 50}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendQuotationView[]).map(quotationViewToQuotation),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.quotations.filter((q) => q.companyId === params.companyId);
      if (params.status && params.status !== 'all') list = list.filter((q) => q.status === params.status);
      if (params.projectId) list = list.filter((q) => q.projectId === params.projectId);
      if (params.search?.trim()) {
        const s = params.search.trim().toLowerCase();
        list = list.filter((q) => q.number.toLowerCase().includes(s) || q.clientName.toLowerCase().includes(s));
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 15);
      return { data: paged.items, meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total } };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getQuotation(id: string): Promise<Quotation> {
  const res = await apiRequest<Quotation>({
    method: 'GET',
    url: `/api/v1/quotations/${id}`,
    mapResponse: (data) => quotationViewToQuotation(data as BackendQuotationView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.quotations.find((q) => q.id === id);
      if (!found) throwNotFound('Quotation', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function saveQuotation(
  companyId: string,
  payload: Partial<Quotation> & { id?: string; postNow?: boolean }
): Promise<Quotation> {
  const res = await apiRequest<Quotation>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/quotations/${payload.id}` : '/api/v1/quotations',
    body: payload,
    mapRequest: (b) => quotationBody(b as Partial<Quotation>),
    mapResponse: (data) => quotationViewToQuotation(data as BackendQuotationView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, payload.postNow ? 'post_document' : 'create_document', requestId);
      const lineItems = payload.lineItems ?? [];
      if (lineItems.length === 0) throwValidationError('At least one line item is required', requestId);
      const subtotal = sumMoney(lineItems.map((l) => l.lineSubtotal));
      const vatTotal = sumMoney(lineItems.map((l) => l.vatAmount));
      const total = sumMoney(lineItems.map((l) => l.lineTotal));
      const status: Quotation['status'] = payload.postNow ? 'posted' : 'draft';

      if (payload.id) {
        const idx = mockDb.quotations.findIndex((q) => q.id === payload.id);
        if (idx < 0) throwNotFound('Quotation', payload.id, requestId);
        const existing = mockDb.quotations[idx];
        const updated: Quotation = {
          ...existing,
          ...payload,
          lineItems,
          subtotal,
          vatTotal,
          total,
          status: payload.postNow ? 'posted' : existing.status,
          timeline: [
            ...existing.timeline,
            {
              id: `tl-${Date.now()}`,
              label: payload.postNow ? 'Posted quotation' : 'Updated draft',
              timestamp: new Date().toISOString(),
              actor: 'Current User',
            },
          ],
        };
        mockDb.quotations[idx] = updated;
        return { data: updated };
      }

      const created: Quotation = {
        id: `qtn-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'quotation'),
        clientId: payload.clientId ?? '',
        clientName: payload.clientName ?? '',
        projectId: payload.projectId ?? '',
        projectName: payload.projectName ?? '',
        siteId: payload.siteId,
        siteName: payload.siteName,
        issueDate: payload.issueDate ?? '2026-12-04',
        validUntil: payload.validUntil ?? '2027-01-03',
        currency: payload.currency ?? 'TZS',
        status,
        lineItems,
        subtotal,
        vatTotal,
        total,
        notes: payload.notes ?? '',
        terms: payload.terms ?? '',
        attachments: payload.attachments ?? [],
        timeline: [{ id: `tl-${Date.now()}`, label: status === 'posted' ? 'Created & posted' : 'Saved draft', timestamp: new Date().toISOString(), actor: 'Current User' }],
      };
      mockDb.quotations.unshift(created);
      return { data: created };
    },
  });
  const saved = res.data;
  if (saved?.id) {
    await uploadPendingReceipt('quotation', saved.id, payload.attachments?.[0]);
  }
  // Real path: POST /quotations only creates a draft — "post" means send it.
  if (
    payload.postNow &&
    !isModuleMocked('quotations') &&
    saved?.id &&
    saved.status === 'draft'
  ) {
    const sent = await apiRequest<Quotation>({
      method: 'POST',
      url: `/api/v1/quotations/${saved.id}/send`,
      mapResponse: (data) => quotationViewToQuotation(data as BackendQuotationView),
    });
    return sent.data;
  }
  return saved;
}

export async function convertQuotationToInvoice(quotationId: string): Promise<Invoice> {
  const res = await apiRequest<Invoice>({
    method: 'POST',
    url: `/api/v1/quotations/${quotationId}/convert`,
    // backend returns { invoice, quotation } — the invoice view is nested
    mapResponse: (data) =>
      invoiceViewToInvoice(((data as { invoice?: BackendInvoiceView }).invoice ?? data) as BackendInvoiceView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'post_document', requestId);
      const q = mockDb.quotations.find((item) => item.id === quotationId);
      if (!q) throwNotFound('Quotation', quotationId, requestId);
      const inv: Invoice = {
        id: `inv-${Date.now()}`,
        companyId: q.companyId,
        number: nextDocNumber(q.companyId, 'invoice'),
        clientId: q.clientId,
        clientName: q.clientName,
        projectId: q.projectId,
        projectName: q.projectName,
        siteId: q.siteId,
        siteName: q.siteName,
        issueDate: '2026-12-04',
        dueDate: '2027-01-03',
        currency: q.currency,
        status: 'draft',
        lineItems: structuredClone(q.lineItems),
        subtotal: q.subtotal,
        vatTotal: q.vatTotal,
        total: q.total,
        paidAmount: '0.00',
        balanceDue: q.total,
        notes: q.notes,
        terms: q.terms,
        attachments: [],
        timeline: [{ id: `tl-${Date.now()}`, label: `Converted from ${q.number}`, timestamp: new Date().toISOString(), actor: 'Current User' }],
      };
      q.convertedInvoiceId = inv.id;
      q.timeline.push({ id: `tl-c-${Date.now()}`, label: `Converted to ${inv.number}`, timestamp: new Date().toISOString(), actor: 'Current User' });
      mockDb.invoices.unshift(inv);
      return { data: inv };
    },
  });
  return res.data;
}

export async function voidQuotation(id: string, reason: string): Promise<Quotation> {
  const res = await apiRequest<Quotation>({
    method: 'POST',
    url: `/api/v1/quotations/${id}/void`,
    body: { reason },
    mapResponse: (data) => quotationViewToQuotation(data as BackendQuotationView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'void_document', requestId);
      const q = mockDb.quotations.find((item) => item.id === id);
      if (!q) throwNotFound('Quotation', id, requestId);
      q.status = 'void';
      q.voidReason = reason;
      q.timeline.push({ id: `tl-v-${Date.now()}`, label: 'Cancelled', timestamp: new Date().toISOString(), actor: 'Current User', detail: reason });
      return { data: { ...q } };
    },
  });
  return res.data;
}

export async function deleteQuotation(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/quotations/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.quotations.findIndex((item) => item.id === id);
      if (idx < 0) throwNotFound('Quotation', id, requestId);
      if (mockDb.quotations[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft quotations can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.quotations.splice(idx, 1);
      return { data: null };
    },
  });
}

export async function listInvoices(params: ListSalesParams): Promise<{ items: Invoice[]; meta: PaginationMeta }> {
  const statusParam = params.status && params.status !== 'all' ? `status=${params.status}&` : '';
  const res = await apiRequest<Invoice[]>({
    method: 'GET',
    url: `/api/v1/invoices?${statusParam}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      dateRangeParams(params) +
      `&limit=${params.limit ?? 50}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendInvoiceView[]).map(invoiceViewToInvoice),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.invoices.filter((inv) => inv.companyId === params.companyId);
      if (params.status && params.status !== 'all') list = list.filter((i) => i.status === params.status);
      if (params.projectId) list = list.filter((i) => i.projectId === params.projectId);
      if (params.search?.trim()) {
        const s = params.search.trim().toLowerCase();
        list = list.filter((i) => i.number.toLowerCase().includes(s) || i.clientName.toLowerCase().includes(s) || i.projectName.toLowerCase().includes(s));
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 15);
      return { data: paged.items, meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total } };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getInvoice(id: string): Promise<Invoice> {
  const res = await apiRequest<Invoice>({
    method: 'GET',
    url: `/api/v1/invoices/${id}`,
    mapResponse: (data) => invoiceViewToInvoice(data as BackendInvoiceView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.invoices.find((i) => i.id === id);
      if (!found) throwNotFound('Invoice', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function saveInvoice(
  companyId: string,
  payload: Partial<Invoice> & { id?: string; postNow?: boolean }
): Promise<Invoice> {
  const res = await apiRequest<Invoice>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/invoices/${payload.id}` : '/api/v1/invoices',
    body: payload,
    mapRequest: (b) => invoiceBody(b as Partial<Invoice>),
    mapResponse: (data) => invoiceViewToInvoice(data as BackendInvoiceView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, payload.postNow ? 'post_document' : 'create_document', requestId);
      const lineItems = payload.lineItems ?? [];
      if (lineItems.length === 0) throwValidationError('At least one line item is required', requestId);
      const subtotal = sumMoney(lineItems.map((l) => l.lineSubtotal));
      const vatTotal = sumMoney(lineItems.map((l) => l.vatAmount));
      const total = sumMoney(lineItems.map((l) => l.lineTotal));

      if (payload.id) {
        const idx = mockDb.invoices.findIndex((i) => i.id === payload.id);
        if (idx < 0) throwNotFound('Invoice', payload.id, requestId);
        const existing = mockDb.invoices[idx];
        const nextStatus: DocumentStatus = payload.postNow ? 'posted' : existing.status;
        const paidAmount = existing.paidAmount || '0.00';
        const balanceDue = subMoney(total, paidAmount);
        const updated: Invoice = {
          ...existing,
          ...payload,
          lineItems,
          subtotal,
          vatTotal,
          total,
          paidAmount,
          balanceDue,
          status: nextStatus,
          timeline: [
            ...existing.timeline,
            { id: `tl-${Date.now()}`, label: payload.postNow ? 'Posted to ledger' : 'Updated draft', timestamp: new Date().toISOString(), actor: 'Current User' },
          ],
        };
        mockDb.invoices[idx] = updated;
        return { data: updated };
      }

      const status: DocumentStatus = payload.postNow ? 'posted' : 'draft';
      const created: Invoice = {
        id: `inv-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'invoice'),
        clientId: payload.clientId ?? '',
        clientName: payload.clientName ?? '',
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
        attachments: payload.attachments ?? [],
        timeline: [{ id: `tl-${Date.now()}`, label: status === 'posted' ? 'Created & posted' : 'Saved draft', timestamp: new Date().toISOString(), actor: 'Current User' }],
      };
      mockDb.invoices.unshift(created);
      if (status === 'posted') {
        appendAuditLog({
          companyId,
          userId: 'usr-1',
          userName: 'Current User',
          recordType: 'Invoice',
          recordId: created.id,
          recordLabel: created.number,
          action: 'post',
          summary: `Posted invoice ${created.number} (${created.clientName})`,
          changes: [{ field: 'total', before: '0.00', after: created.total }],
        });
      }
      return { data: created };
    },
  });
  const saved = res.data;
  if (saved?.id) {
    await uploadPendingAttachments('invoice', saved.id, payload.attachments ?? []);
  }
  if (payload.postNow && !isModuleMocked('invoices') && saved?.id && saved.status === 'draft') {
    const posted = await apiRequest<Invoice>({
      method: 'POST',
      url: `/api/v1/invoices/${saved.id}/post`,
      mapResponse: (data) => invoiceViewToInvoice(data as BackendInvoiceView),
    });
    return posted.data;
  }
  return saved;
}

export async function voidInvoice(id: string, reason: string): Promise<Invoice> {
  const res = await apiRequest<Invoice>({
    method: 'POST',
    url: `/api/v1/invoices/${id}/void`,
    body: { reason },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'void_document', requestId);
      const inv = mockDb.invoices.find((i) => i.id === id);
      if (!inv) throwNotFound('Invoice', id, requestId);
      inv.status = 'void';
      inv.balanceDue = '0.00';
      inv.voidReason = reason;
      inv.timeline.push({ id: `tl-v-${Date.now()}`, label: 'Cancelled', timestamp: new Date().toISOString(), actor: 'Current User', detail: reason });
      appendAuditLog({
        companyId: inv.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Invoice',
        recordId: inv.id,
        recordLabel: inv.number,
        action: 'void',
        summary: `Cancelled invoice ${inv.number}: ${reason}`,
        changes: [{ field: 'status', before: 'posted', after: 'void' }],
      });
      return { data: { ...inv } };
    },
  });
  return res.data;
}

export async function deleteInvoice(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/invoices/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.invoices.findIndex((i) => i.id === id);
      if (idx < 0) throwNotFound('Invoice', id, requestId);
      if (mockDb.invoices[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft invoices can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.invoices.splice(idx, 1);
      return { data: null };
    },
  });
}

export async function voidPayment(id: string, reason: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'POST',
    url: `/api/v1/payments/${id}/void`,
    body: { reason },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'void_document', requestId);
      const pr = mockDb.paymentsReceived.find((p) => p.id === id);
      if (pr) {
        pr.status = 'void';
        return { data: pr };
      }
      const pm = mockDb.paymentsMade.find((p) => p.id === id);
      if (pm) {
        pm.status = 'void';
        return { data: pm };
      }
      throwNotFound('Payment', id, requestId);
    },
  });
}

export async function listPaymentsReceived(companyId: string, year?: number): Promise<PaymentReceived[]> {
  const res = await apiRequest<PaymentReceived[]>({
    method: 'GET',
    url: `/api/v1/payments?direction=received&limit=100` + (year ? `&year=${year}` : ''),
    mapResponse: (data) => (data as BackendPaymentView[]).map(paymentViewToReceived),
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.paymentsReceived.filter((p) => p.companyId === companyId) };
    },
  });
  return res.data;
}

export async function recordPaymentReceived(
  companyId: string,
  payload: Omit<PaymentReceived, 'id' | 'companyId' | 'number'>
): Promise<PaymentReceived> {
  const res = await apiRequest<PaymentReceived>({
    method: 'POST',
    url: '/api/v1/payments',
    body: payload,
    mapRequest: (b) => {
      const p = b as Omit<PaymentReceived, 'id' | 'companyId' | 'number'>;
      return {
        direction: 'received',
        contactId: p.clientId || null,
        accountId: p.bankAccountId || null,
        paymentDate: p.date || null,
        amount: p.amount,
        method: p.method === 'bank_transfer' ? 'bank' : p.method,
        reference: p.reference || null,
        notes: p.notes || null,
        allocations: (p.allocations ?? [])
          .filter((a) => isPositiveMoney(a.allocatedAmount))
          .map((a) => ({ invoiceId: a.documentId, amount: a.allocatedAmount })),
      };
    },
    mapResponse: (data) => paymentViewToReceived(data as BackendPaymentView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'post_document', requestId);
      if (!isPositiveMoney(payload.amount)) {
        throwValidationError('Payment amount must be greater than zero', requestId, { amount: 'Invalid amount' });
      }
      const created: PaymentReceived = {
        ...payload,
        id: `pr-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'payment'),
      };
      for (const alloc of payload.allocations) {
        if (isPositiveMoney(alloc.allocatedAmount)) {
          const inv = mockDb.invoices.find((i) => i.id === alloc.documentId);
          if (inv) {
            inv.paidAmount = addMoney(inv.paidAmount, alloc.allocatedAmount);
            inv.balanceDue = subMoney(inv.total, inv.paidAmount);
            inv.status = cmpMoney(inv.balanceDue, '0.00') <= 0 ? 'paid' : 'partially_paid';
            inv.timeline.push({
              id: `tl-p-${Date.now()}`,
              label: `Payment ${created.number} applied`,
              timestamp: new Date().toISOString(),
              actor: 'Current User',
              detail: `TSh ${alloc.allocatedAmount}`,
            });
          }
        }
      }
      mockDb.paymentsReceived.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}
