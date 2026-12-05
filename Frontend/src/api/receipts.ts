import { cmpMoney } from '../lib/money';
import { apiRequest } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { ReceiptLibraryItem } from './types';

export interface ReceiptFilterParams {
  companyId: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
  supplier?: string;
  projectId?: string;
  siteId?: string;
  minAmount?: string;
  maxAmount?: string;
  documentType?: 'all' | 'bill' | 'expense' | 'cash_voucher';
}

export async function listReceipts(params: ReceiptFilterParams): Promise<ReceiptLibraryItem[]> {
  const res = await apiRequest<ReceiptLibraryItem[]>({
    method: 'GET',
    url: `/api/v1/receipts?companyId=${params.companyId}`,
    mockHandler: async () => {
      await mockDelay();
      const items: ReceiptLibraryItem[] = [];

      for (const b of mockDb.bills) {
        if (b.companyId === params.companyId && b.receiptAttachment) {
          items.push({
            id: b.receiptAttachment.id,
            companyId: b.companyId,
            fileName: b.receiptAttachment.fileName,
            mimeType: b.receiptAttachment.mimeType,
            previewUrl: b.receiptAttachment.previewUrl,
            uploadedAt: b.receiptAttachment.uploadedAt,
            documentType: 'bill',
            documentId: b.id,
            documentNumber: b.number,
            supplierName: b.supplierName,
            projectId: b.projectId,
            projectName: b.projectName,
            siteId: b.siteId,
            siteName: b.siteName,
            amount: b.total,
            date: b.issueDate,
          });
        }
      }

      for (const e of mockDb.expenses) {
        if (e.companyId === params.companyId && e.receiptAttachment) {
          items.push({
            id: e.receiptAttachment.id,
            companyId: e.companyId,
            fileName: e.receiptAttachment.fileName,
            mimeType: e.receiptAttachment.mimeType,
            previewUrl: e.receiptAttachment.previewUrl,
            uploadedAt: e.receiptAttachment.uploadedAt,
            documentType: 'expense',
            documentId: e.id,
            documentNumber: e.number,
            supplierName: e.supplierName,
            projectId: e.projectId,
            projectName: e.projectName,
            siteId: e.siteId,
            siteName: e.siteName,
            amount: e.total,
            date: e.date,
          });
        }
      }

      for (const cv of mockDb.vouchers) {
        if (cv.companyId === params.companyId && cv.receiptAttachment) {
          items.push({
            id: cv.receiptAttachment.id,
            companyId: cv.companyId,
            fileName: cv.receiptAttachment.fileName,
            mimeType: cv.receiptAttachment.mimeType,
            previewUrl: cv.receiptAttachment.previewUrl,
            uploadedAt: cv.receiptAttachment.uploadedAt,
            documentType: 'cash_voucher',
            documentId: cv.id,
            documentNumber: cv.number,
            supplierName: cv.payeeName,
            projectId: cv.projectId,
            projectName: cv.projectName,
            siteId: cv.siteId,
            siteName: cv.siteName,
            amount: cv.amount,
            date: cv.date,
          });
        }
      }

      let filtered = items.sort((a, b) => b.date.localeCompare(a.date));

      if (params.documentType && params.documentType !== 'all') {
        filtered = filtered.filter((r) => r.documentType === params.documentType);
      }
      if (params.projectId) filtered = filtered.filter((r) => r.projectId === params.projectId);
      if (params.siteId) filtered = filtered.filter((r) => r.siteId === params.siteId);
      if (params.supplier?.trim()) {
        const s = params.supplier.trim().toLowerCase();
        filtered = filtered.filter((r) => r.supplierName.toLowerCase().includes(s));
      }
      if (params.fromDate) filtered = filtered.filter((r) => r.date >= params.fromDate!);
      if (params.toDate) filtered = filtered.filter((r) => r.date <= params.toDate!);
      if (params.minAmount && Number(params.minAmount) > 0) {
        filtered = filtered.filter((r) => cmpMoney(r.amount, params.minAmount!) >= 0);
      }
      if (params.maxAmount && Number(params.maxAmount) > 0) {
        filtered = filtered.filter((r) => cmpMoney(r.amount, params.maxAmount!) <= 0);
      }
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        filtered = filtered.filter(
          (r) =>
            r.fileName.toLowerCase().includes(q) ||
            r.documentNumber.toLowerCase().includes(q) ||
            r.supplierName.toLowerCase().includes(q) ||
            r.projectName.toLowerCase().includes(q)
        );
      }

      return { data: filtered };
    },
  });
  return res.data;
}
