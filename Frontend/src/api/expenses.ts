import { apiRequest } from './client';
import { assertPermission, mockDelay, paginateKeyset, throwNotFound } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { CashVoucher, Expense, PaginationMeta, VoucherStatus } from './types';

export interface ListExpensesParams {
  companyId: string;
  status?: string;
  search?: string;
  projectId?: string;
  cursor?: string | null;
  limit?: number;
}

export async function listExpenses(params: ListExpensesParams): Promise<{ items: Expense[]; meta: PaginationMeta }> {
  const res = await apiRequest<Expense[]>({
    method: 'GET',
    url: `/api/v1/expenses?status=${params.status ?? 'all'}`,
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.expenses.filter((e) => e.companyId === params.companyId);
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
    method: payload.id ? 'PUT' : 'POST',
    url: payload.id ? `/api/v1/expenses/${payload.id}` : '/api/v1/expenses',
    body: payload,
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
  return res.data;
}

export async function transitionExpenseStatus(id: string, nextStatus: VoucherStatus): Promise<Expense> {
  const res = await apiRequest<Expense>({
    method: 'POST',
    url: `/api/v1/expenses/${id}/${nextStatus}`,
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

export async function listCashVouchers(params: ListExpensesParams): Promise<{ items: CashVoucher[]; meta: PaginationMeta }> {
  const res = await apiRequest<CashVoucher[]>({
    method: 'GET',
    url: `/api/v1/cash-vouchers?status=${params.status ?? 'all'}`,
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
    method: payload.id ? 'PUT' : 'POST',
    url: payload.id ? `/api/v1/cash-vouchers/${payload.id}` : '/api/v1/cash-vouchers',
    body: payload,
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
  return res.data;
}

export async function transitionVoucherStatus(id: string, nextStatus: VoucherStatus): Promise<CashVoucher> {
  const res = await apiRequest<CashVoucher>({
    method: 'POST',
    url: `/api/v1/cash-vouchers/${id}/${nextStatus}`,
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
