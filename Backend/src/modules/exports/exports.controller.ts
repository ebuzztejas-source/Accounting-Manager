import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  getExportJob,
  parseExportBody,
  renderDocumentPdfFor,
  requestExport,
} from './exports.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function metadata(req: Request): RequestMetadata & { actorUserId: string } {
  const actorUserId = req.auth?.userId;
  if (!actorUserId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function companyId(req: Request): string {
  const id = req.auth?.companyId;
  if (!id) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return id;
}

export const createExportController = asyncHandler(async (req, res) => {
  const body = parseExportBody(requestBody(req));
  const result = await requestExport(companyId(req), body, metadata(req));
  if (result.status === 202) {
    res.status(202).json({ data: { jobId: result.jobId, status: 'queued' }, meta: {} });
    return;
  }
  res.json({ data: { downloadUrl: result.downloadUrl, fileName: result.fileName }, meta: {} });
});

export const getExportJobController = asyncHandler(async (req, res) => {
  const job = await getExportJob(companyId(req), String(req.params.jobId));
  res.json({ data: job, meta: {} });
});

function documentPdf(
  kind: 'invoice' | 'quotation' | 'bill' | 'voucher' | 'expense' | 'payslip',
) {
  return asyncHandler(async (req, res) => {
    const buffer = await renderDocumentPdfFor(
      companyId(req),
      kind,
      String(req.params.id),
      kind === 'payslip' ? String(req.params.employeeId) : undefined,
    );
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${kind}.pdf"`);
    res.send(buffer);
  });
}

export const invoicePdfController = documentPdf('invoice');
export const quotationPdfController = documentPdf('quotation');
export const billPdfController = documentPdf('bill');
export const voucherPdfController = documentPdf('voucher');
export const expensePdfController = documentPdf('expense');
export const payslipPdfController = documentPdf('payslip');
