import { API_BASE_URL, ensureFreshAccessToken } from './auth';
import { getAccessToken } from '../auth/session';
import { apiRequest, getActiveCompanyId } from './client';
import { mockDelay } from './mock/helpers';
import { mockDb } from './mock/store';
import type { ExportJob } from './types';

// ---------------------------------------------------------------------------
// Real backend contract
// POST /exports {type, format, params} → 200 {downloadUrl,fileName} | 202 {jobId}
// GET  /exports/:jobId → {status, downloadUrl?, fileName?, error?}
// Doc PDFs: GET /<entity>/:id/pdf → application/pdf binary
// ---------------------------------------------------------------------------

export interface ExportRequestParams {
  type: string;
  format: 'xlsx' | 'pdf';
  params: Record<string, unknown>;
}

export interface ExportJobStatus {
  status: string;
  downloadUrl?: string;
  fileName?: string;
  error?: string | null;
}

export interface ExportRequestResult {
  downloadUrl?: string;
  fileName?: string;
  jobId?: string;
}

/** Frontend report keys → backend export types. */
export function exportTypeForReport(reportKey: string): string {
  switch (reportKey) {
    case 'profit-and-loss': return 'profit-loss';
    case 'vat-report': return 'vat';
    case 'receivables-ageing': return 'ageing-receivables';
    case 'payables-ageing': return 'ageing-payables';
    default: return reportKey;
  }
}

/** Backend POST /exports accepted types (mirrors EXPORT_TYPES in exports.service.ts). */
const BACKEND_EXPORT_TYPES = new Set([
  'invoices', 'bills', 'quotations', 'expenses', 'payments', 'journal',
  'ledger-account', 'ledger-contact', 'cash-vouchers', 'payroll-runs',
  'profit-loss', 'balance-sheet', 'trial-balance', 'vat',
  'ageing-receivables', 'ageing-payables',
  'payroll-register', 'payroll-statutory',
]);

export function isExportableReport(reportKey: string): boolean {
  return BACKEND_EXPORT_TYPES.has(exportTypeForReport(reportKey));
}

export async function requestExport(req: ExportRequestParams): Promise<ExportRequestResult> {
  const res = await apiRequest<ExportRequestResult>({
    method: 'POST',
    url: '/api/v1/exports',
    body: req,
    financialDocument: true,
  });
  return res.data;
}

export async function getExportJob(jobId: string): Promise<ExportJobStatus> {
  const res = await apiRequest<ExportJobStatus>({
    method: 'GET',
    url: `/api/v1/exports/${jobId}`,
  });
  return res.data;
}

export interface PollOptions {
  signal?: AbortSignal;
  /** Called on every poll with the latest status. */
  onUpdate?: (job: ExportJobStatus) => void;
  /** Max wait — default 5 minutes. */
  timeoutMs?: number;
  /** First poll delay — default 2000ms (tests may lower it). */
  baseDelayMs?: number;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Poll GET /exports/:jobId with gradual back-off (2s → 10s cap), stopping after
 * `timeoutMs` (default 5 min). Rejects on abort/timeout/failure.
 */
export async function pollExportJob(jobId: string, opts: PollOptions = {}): Promise<ExportJobStatus> {
  const timeoutMs = opts.timeoutMs ?? 5 * 60 * 1000;
  const baseDelay = opts.baseDelayMs ?? 2000;
  const started = Date.now();
  let delay = baseDelay;
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (Date.now() - started > timeoutMs) {
      throw new Error('Export is taking too long. Please try again later.');
    }
    const job = await getExportJob(jobId);
    opts.onUpdate?.(job);
    if (job.status === 'done') return job;
    if (job.status === 'failed' || job.status === 'error') {
      throw new Error(job.error ?? 'Export failed.');
    }
    await sleep(Math.min(delay, 10000), opts.signal);
    delay = Math.min(delay * 1.5, 10000);
  }
}

/** Trigger a browser download for a (presigned) URL. */
export function triggerDownload(url: string, fileName?: string): void {
  const a = document.createElement('a');
  a.href = url;
  if (fileName) a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Full export flow: request → (poll when a jobId comes back) → download.
 * `onPreparing` fires when the API returns 202 so the UI can toast.
 */
export async function runExportAndDownload(
  req: ExportRequestParams,
  opts: PollOptions & { onPreparing?: () => void } = {},
): Promise<ExportJobStatus | { downloadUrl: string; fileName?: string }> {
  const first = await requestExport(req);
  if (first.downloadUrl) {
    triggerDownload(first.downloadUrl, first.fileName);
    return { downloadUrl: first.downloadUrl, fileName: first.fileName };
  }
  if (!first.jobId) throw new Error('Export request returned neither a file nor a job.');
  opts.onPreparing?.();
  const job = await pollExportJob(first.jobId, opts);
  if (job.downloadUrl) triggerDownload(job.downloadUrl, job.fileName);
  return job;
}

/**
 * Fetch an authenticated PDF (invoice/quotation/bill/voucher/expense/payslip)
 * as a blob and open it via an object URL — the API requires the Bearer token.
 */
export async function openDocumentPdf(path: string): Promise<void> {
  const headers = (token: string | null) => ({
    Authorization: `Bearer ${token ?? 'tas-session-token'}`,
    'X-Company-Id': getActiveCompanyId(),
  });
  let res = await fetch(`${API_BASE_URL}${path}`, { headers: headers(getAccessToken()) });
  if (res.status === 401) {
    const fresh = await ensureFreshAccessToken();
    if (fresh) res = await fetch(`${API_BASE_URL}${path}`, { headers: headers(fresh) });
  }
  if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  // Revoke later so the tab has time to load.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------------------
// Export job history — the backend exposes no list endpoint, so the client
// keeps a session-scoped history of jobs it created (localStorage).
// ---------------------------------------------------------------------------

export interface LocalExportJob extends ExportJob {
  type?: string;
  params?: Record<string, unknown>;
  downloadUrl?: string;
}

const LS_KEY = 'tas_export_jobs';

export function listLocalExportJobs(companyId: string): LocalExportJob[] {
  try {
    const raw = localStorage.getItem(`${LS_KEY}:${companyId}`);
    return raw ? (JSON.parse(raw) as LocalExportJob[]) : [];
  } catch {
    return [];
  }
}

export function recordLocalExportJob(companyId: string, job: LocalExportJob): void {
  try {
    const list = listLocalExportJobs(companyId).filter((j) => j.id !== job.id);
    list.unshift(job);
    localStorage.setItem(`${LS_KEY}:${companyId}`, JSON.stringify(list.slice(0, 50)));
  } catch {
    // storage unavailable — history is best-effort
  }
}

export function updateLocalExportJob(companyId: string, id: string, patch: Partial<LocalExportJob>): void {
  try {
    const list = listLocalExportJobs(companyId).map((j) => (j.id === id ? { ...j, ...patch } : j));
    localStorage.setItem(`${LS_KEY}:${companyId}`, JSON.stringify(list));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Legacy list/create/retry signatures — mock path only.
// ---------------------------------------------------------------------------

export async function listExports(companyId: string): Promise<ExportJob[]> {
  const res = await apiRequest<ExportJob[]>({
    method: 'GET',
    url: `/api/v1/exports?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.exports.filter((e) => e.companyId === companyId) };
    },
  });
  return res.data;
}

export async function createExportJob(
  companyId: string,
  title: string,
  format: 'xlsx' | 'pdf' | 'csv',
  reportType: string
): Promise<ExportJob> {
  const res = await apiRequest<ExportJob>({
    method: 'POST',
    url: '/api/v1/exports',
    body: { title, format, reportType },
    mockHandler: async () => {
      await mockDelay();
      const job: ExportJob = {
        id: `expj-${Date.now()}`,
        companyId,
        title,
        format,
        reportType,
        createdAt: new Date().toISOString(),
        createdBy: 'Current User',
        status: 'done',
        progress: 100,
        fileSize: '196 KB',
      };
      mockDb.exports.unshift(job);
      return { data: job };
    },
  });
  return res.data;
}

export async function retryExportJob(id: string): Promise<ExportJob> {
  const res = await apiRequest<ExportJob>({
    method: 'POST',
    url: `/api/v1/exports/${id}/retry`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const job = mockDb.exports.find((e) => e.id === id);
      if (!job) throw new Error(`Export job ${id} not found (${requestId})`);
      job.status = 'done';
      job.progress = 100;
      job.fileSize = '318 KB';
      job.errorMessage = undefined;
      return { data: { ...job } };
    },
  });
  return res.data;
}
