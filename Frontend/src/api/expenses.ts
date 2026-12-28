import { apiRequest, ApiClientError } from './client';
import { uploadPendingReceipt } from './attachments';
import { assertPermission, mockDelay, paginateKeyset, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { AttachmentItem, CashVoucher, Expense, PaginationMeta, VoucherStatus } from './types';

interface BackendExpenseView {
  id: string; companyId: string; number: string;
  expenseDate: string;
  payeeContactId: string | null; payeeContactName?: string | null; payeeName: string | null;
  expenseAccountId: string; expenseAccountCode?: string | null; expenseAccountName?: string | null;
  paidFromAccountId: string; paidFromAccountCode?: string | null; paidFromAccountName?: string | null;
  projectId: string | null; projectName?: string | null;
  siteId: string | null; siteName?: string | null;
  amount: string; taxAmount: string; vatTreatment?: string; total: string;
  method: string; reference: string | null; description: string | null;
  status: string; voidReason: string | null; createdAt?: string;
}

interface BackendVoucherView {
  id: string; companyId: string; voucherNo: string; voucherDate: string;
  payeeName: string; purpose: string; amount: string;
  projectId: string | null; projectName?: string | null;
  siteId: string | null; siteName?: string | null;
  status: string; approvedBy?: string | null; approvedAt?: string | null;
  expenseId: string | null; createdAt?: string;
}

const EXP_STATUS_MAP: Record<string, VoucherStatus> = {
  draft: 'draft', posted: 'paid', void: 'void',
};

function expenseViewToExpense(v: BackendExpenseView): Expense {
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.number,
    date: v.expenseDate,
    supplierId: v.payeeContactId ?? undefined,
    supplierName: v.payeeContactName ?? v.payeeName ?? '',
    projectId: v.projectId ?? '',
    projectName: v.projectName ?? '',
    siteId: v.siteId ?? undefined,
    siteName: v.siteName ?? undefined,
    accountId: v.expenseAccountId,
    accountName: v.expenseAccountName ?? '',
    paidFromAccountId: v.paidFromAccountId,
    description: v.description ?? '',
    subtotal: v.amount,
    vatAmount: v.taxAmount,
    vatTreatment: (v.vatTreatment as Expense['vatTreatment']) ?? 'standard',
    total: v.total,
    status: EXP_STATUS_MAP[v.status] ?? 'draft',
    receiptAttachment: null,
    notes: '',
  };
}

function voucherViewToVoucher(v: BackendVoucherView): CashVoucher {
  return {
    id: v.id,
    companyId: v.companyId,
    number: v.voucherNo,
    date: v.voucherDate,
    payeeName: v.payeeName,
    projectId: v.projectId ?? '',
    projectName: v.projectName ?? '',
    siteId: v.siteId ?? undefined,
    siteName: v.siteName ?? undefined,
    accountId: '',
    accountName: '',
    purpose: v.purpose,
    amount: v.amount,
    status: (v.status as VoucherStatus) ?? 'draft',
    preparedBy: '',
    approvedBy: v.approvedBy ?? undefined,
    approvedAt: typeof v.approvedAt === 'string' ? v.approvedAt : undefined,
    receiptAttachment: null as AttachmentItem | null,
    notes: '',
  };
}

function expenseBody(p: Partial<Expense>): Record<string, unknown> {
  return {
    expenseDate: p.date || null,
    payeeContactId: p.supplierId || null,
    payeeName: p.supplierName || null,
    expenseAccountId: p.accountId || null,
    paidFromAccountId: p.paidFromAccountId || null,
    projectId: p.projectId || null,
    siteId: p.siteId || null,
    amount: p.subtotal || null,
    taxAmount: p.vatAmount || null,
    vatTreatment: p.vatTreatment,
    method: 'cash',
    reference: null,
    description: p.description || null,
  };
}

function voucherBody(p: Partial<CashVoucher>): Record<string, unknown> {
  return {
    payeeName: p.payeeName || null,
    purpose: p.purpose || null,
    amount: p.amount || null,
    voucherDate: p.date || null,
    projectId: p.projectId || null,
    siteId: p.siteId || null,
  };
}

export interface ListExpensesParams {
  companyId: string;
  status?: string;
  search?: string;
  projectId?: string;
  vatTreatment?: string;
  from?: string;
  to?: string;
  cursor?: string | null;
  limit?: number;
}

function dateRangeParams(params: { from?: string; to?: string }): string {
  let out = '';
  if (params.from) out += `&from=${encodeURIComponent(params.from)}`;
  if (params.to) out += `&to=${encodeURIComponent(params.to)}`;
  return out;
}

export async function listExpenses(params: ListExpensesParams): Promise<{ items: Expense[]; meta: PaginationMeta }> {
  const statusParam = params.status && params.status !== 'all' ? `status=${params.status}&` : '';
  const vatParam = params.vatTreatment && params.vatTreatment !== 'all' ? `&vatTreatment=${params.vatTreatment}` : '';
  const res = await apiRequest<Expense[]>({
    method: 'GET',
    url: `/api/v1/expenses?${statusParam}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      vatParam +
      dateRangeParams(params) +
      `&limit=${params.limit ?? 50}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendExpenseView[]).map(expenseViewToExpense),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.expenses.filter((e) => e.companyId === params.companyId);
      if (params.vatTreatment && params.vatTreatment !== 'all') {
        list = list.filter((e) => (e.vatTreatment ?? 'standard') === params.vatTreatment);
      }
      if (params.status && params.status !== 'all') list = list.filter((e) => e.status === params.status);
      if (params.projectId) list = list.filter((e) => e.projectId === params.projectId);
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        list = list.filter(
          (e) =>
            e.number.toLowerCase().includes(q) ||
            e.description.toLowerCase().includes(q) ||
            e.supplierName.toLowerCase().includes(q)
        );
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 15);
      return { data: paged.items, meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total } };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getExpense(id: string): Promise<Expense> {
  const res = await apiRequest<Expense>({
    method: 'GET',
    url: `/api/v1/expenses/${id}`,
    mapResponse: (data) => expenseViewToExpense(data as BackendExpenseView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.expenses.find((e) => e.id === id);
      if (!found) throwNotFound('Expense', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function saveExpense(companyId: string, payload: Partial<Expense> & { id?: string }): Promise<Expense> {
  const res = await apiRequest<Expense>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/expenses/${payload.id}` : '/api/v1/expenses',
    body: payload,
    mapRequest: (b) => expenseBody(b as Partial<Expense>),
    mapResponse: (data) => expenseViewToExpense(data as BackendExpenseView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'create_document', requestId);
      if (payload.id) {
        const idx = mockDb.expenses.findIndex((e) => e.id === payload.id);
        if (idx < 0) throwNotFound('Expense', payload.id, requestId);
        const updated = { ...mockDb.expenses[idx], ...payload };
        mockDb.expenses[idx] = updated;
        return { data: updated };
      }
      const created: Expense = {
        id: `exp-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'expense'),
        date: payload.date ?? '2026-12-04',
        supplierName: payload.supplierName ?? '',
        projectId: payload.projectId ?? '',
        projectName: payload.projectName ?? '',
        siteId: payload.siteId,
        siteName: payload.siteName,
        accountId: payload.accountId ?? 'acc-5200',
        accountName: payload.accountName ?? 'Site Office, Safety & Utilities',
        paidFromAccountId: payload.paidFromAccountId ?? 'bnk-3',
        description: payload.description ?? '',
        subtotal: payload.subtotal ?? '0.00',
        vatAmount: payload.vatAmount ?? '0.00',
        total: payload.total ?? '0.00',
        status: 'draft',
        receiptAttachment: payload.receiptAttachment ?? null,
        notes: payload.notes ?? '',
      };
      mockDb.expenses.unshift(created);
      return { data: created };
    },
  });
  if (res.data?.id) {
    await uploadPendingReceipt('expense', res.data.id, payload.receiptAttachment);
  }
  return res.data;
}

export async function transitionExpenseStatus(
  id: string,
  nextStatus: VoucherStatus,
  reason?: string,
): Promise<Expense> {
  const res = await apiRequest<Expense>({
    method: 'POST',
    url: `/api/v1/expenses/${id}/${nextStatus === 'void' ? 'void' : 'post'}`,
    body: nextStatus === 'void' ? { reason: reason || 'Cancelled' } : undefined,
    mapResponse: (data) => expenseViewToExpense(data as BackendExpenseView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      if (nextStatus === 'approved') assertPermission(role, 'approve_voucher', requestId);
      if (nextStatus === 'paid') assertPermission(role, 'pay_voucher', requestId);
      if (nextStatus === 'void') assertPermission(role, 'void_document', requestId);

      const exp = mockDb.expenses.find((e) => e.id === id);
      if (!exp) throwNotFound('Expense', id, requestId);
      const prev = exp.status;
      exp.status = nextStatus;
      if (nextStatus === 'approved') {
        exp.approvedBy = 'Current User';
        exp.approvedAt = new Date().toISOString();
      } else if (nextStatus === 'paid') {
        exp.paidAt = new Date().toISOString();
      }
      appendAuditLog({
        companyId: exp.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Expense',
        recordId: exp.id,
        recordLabel: exp.number,
        action: nextStatus === 'approved' ? 'approve' : nextStatus === 'paid' ? 'pay' : 'void',
        summary: `Changed expense ${exp.number} status from ${prev} to ${nextStatus}`,
        changes: [{ field: 'status', before: prev, after: nextStatus }],
      });
      return { data: { ...exp } };
    },
  });
  return res.data;
}

export async function deleteExpense(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/expenses/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.expenses.findIndex((e) => e.id === id);
      if (idx < 0) throwNotFound('Expense', id, requestId);
      if (mockDb.expenses[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft expenses can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.expenses.splice(idx, 1);
      return { data: null };
    },
  });
}

export async function listCashVouchers(params: ListExpensesParams): Promise<{ items: CashVoucher[]; meta: PaginationMeta }> {
  const statusParam = params.status && params.status !== 'all' ? `status=${params.status}&` : '';
  const res = await apiRequest<CashVoucher[]>({
    method: 'GET',
    url: `/api/v1/cash-vouchers?${statusParam}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      dateRangeParams(params) +
      `&limit=${params.limit ?? 50}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendVoucherView[]).map(voucherViewToVoucher),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.vouchers.filter((v) => v.companyId === params.companyId);
      if (params.status && params.status !== 'all') list = list.filter((v) => v.status === params.status);
      if (params.projectId) list = list.filter((v) => v.projectId === params.projectId);
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        list = list.filter(
          (v) =>
            v.number.toLowerCase().includes(q) ||
            v.payeeName.toLowerCase().includes(q) ||
            v.purpose.toLowerCase().includes(q)
        );
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 15);
      return { data: paged.items, meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total } };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getCashVoucher(id: string): Promise<CashVoucher> {
  const res = await apiRequest<CashVoucher>({
    method: 'GET',
    url: `/api/v1/cash-vouchers/${id}`,
    mapResponse: (data) => voucherViewToVoucher(data as BackendVoucherView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.vouchers.find((v) => v.id === id);
      if (!found) throwNotFound('Cash Voucher', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function saveCashVoucher(
  companyId: string,
  payload: Partial<CashVoucher> & { id?: string }
): Promise<CashVoucher> {
  const res = await apiRequest<CashVoucher>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/cash-vouchers/${payload.id}` : '/api/v1/cash-vouchers',
    body: payload,
    mapRequest: (b) => voucherBody(b as Partial<CashVoucher>),
    mapResponse: (data) => voucherViewToVoucher(data as BackendVoucherView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'create_document', requestId);
      if (payload.id) {
        const idx = mockDb.vouchers.findIndex((v) => v.id === payload.id);
        if (idx < 0) throwNotFound('Cash Voucher', payload.id, requestId);
        const updated = { ...mockDb.vouchers[idx], ...payload };
        mockDb.vouchers[idx] = updated;
        return { data: updated };
      }
      const created: CashVoucher = {
        id: `cv-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'voucher'),
        date: payload.date ?? '2026-12-04',
        payeeName: payload.payeeName ?? '',
        projectId: payload.projectId ?? '',
        projectName: payload.projectName ?? '',
        siteId: payload.siteId,
        siteName: payload.siteName,
        accountId: payload.accountId ?? 'acc-5200',
        accountName: payload.accountName ?? 'Site Office, Safety & Utilities',
        purpose: payload.purpose ?? '',
        amount: payload.amount ?? '0.00',
        status: 'draft',
        preparedBy: 'Current User',
        receiptAttachment: payload.receiptAttachment ?? null,
        notes: payload.notes ?? '',
      };
      mockDb.vouchers.unshift(created);
      return { data: created };
    },
  });
  if (res.data?.id) {
    await uploadPendingReceipt('cash_voucher', res.data.id, payload.receiptAttachment);
  }
  return res.data;
}

export async function transitionVoucherStatus(
  id: string,
  nextStatus: VoucherStatus,
  payDetails?: { expenseAccountId: string; paidFromAccountId: string }
): Promise<CashVoucher> {
  const res = await apiRequest<CashVoucher>({
    method: 'POST',
    url: `/api/v1/cash-vouchers/${id}/${nextStatus === 'approved' ? 'approve' : nextStatus === 'paid' ? 'pay' : nextStatus}`,
    body: nextStatus === 'paid' ? payDetails : undefined,
    mapResponse: (data) => voucherViewToVoucher(data as BackendVoucherView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      if (nextStatus === 'approved') assertPermission(role, 'approve_voucher', requestId);
      if (nextStatus === 'paid') assertPermission(role, 'pay_voucher', requestId);
      if (nextStatus === 'void') assertPermission(role, 'void_document', requestId);

      const cv = mockDb.vouchers.find((v) => v.id === id);
      if (!cv) throwNotFound('Cash Voucher', id, requestId);
      const prev = cv.status;
      cv.status = nextStatus;
      if (nextStatus === 'approved') {
        cv.approvedBy = 'Current User';
        cv.approvedAt = new Date().toISOString();
      } else if (nextStatus === 'paid') {
        cv.paidAt = new Date().toISOString();
      }
      appendAuditLog({
        companyId: cv.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'CashVoucher',
        recordId: cv.id,
        recordLabel: cv.number,
        action: nextStatus === 'approved' ? 'approve' : nextStatus === 'paid' ? 'pay' : 'void',
        summary: `Changed voucher ${cv.number} status from ${prev} to ${nextStatus}`,
        changes: [{ field: 'status', before: prev, after: nextStatus }],
      });
      return { data: { ...cv } };
    },
  });
  return res.data;
}

export async function deleteCashVoucher(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/cash-vouchers/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.vouchers.findIndex((v) => v.id === id);
      if (idx < 0) throwNotFound('Cash Voucher', id, requestId);
      if (mockDb.vouchers[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft cash vouchers can be deleted.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.vouchers.splice(idx, 1);
      return { data: null };
    },
  });
}
