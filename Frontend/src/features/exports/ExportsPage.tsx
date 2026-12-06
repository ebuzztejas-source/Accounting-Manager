import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, RefreshCw } from 'lucide-react';
import {
  createExportJob,
  exportTypeForReport,
  listExports,
  listLocalExportJobs,
  recordLocalExportJob,
  retryExportJob,
  runExportAndDownload,
  triggerDownload,
  updateLocalExportJob,
  type LocalExportJob,
} from '../../api/exports';
import { generateReport, type ReportKey } from '../../api/reports';
import { isModuleMocked } from '../../api/client';
import type { ExportJob } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { downloadCsv } from '../../lib/csv';
import { formatDateTime, TODAY_ISO } from '../../lib/dates';

const REPORT_TYPES: Array<{ value: ReportKey; label: string }> = [
  { value: 'profit-and-loss', label: 'Profit and Loss' },
  { value: 'balance-sheet', label: 'Balance Sheet' },
  { value: 'trial-balance', label: 'Trial Balance' },
  { value: 'vat-report', label: 'TRA VAT Report (18%)' },
  { value: 'receivables-ageing', label: 'Receivables Ageing' },
  { value: 'payables-ageing', label: 'Payables Ageing' },
  { value: 'balances-owed', label: 'Balances Owed Summary' },
  { value: 'cash-position', label: 'Cash Position' },
];

const PERIOD_FROM = `${TODAY_ISO.slice(0, 7)}-01`;

export function ExportsPage() {
  const { companyId } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const cid = companyId || 'comp-mlima';
  const realExports = !isModuleMocked('exports');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reportType, setReportType] = useState<ReportKey>('profit-and-loss');
  const [format, setFormat] = useState<'xlsx' | 'pdf' | 'csv'>('xlsx');
  const [customTitle, setCustomTitle] = useState('');

  const { data: exportsList = [], isLoading, error, refetch } = useQuery({
    queryKey: ['exports', cid, realExports],
    queryFn: async () => {
      if (realExports) return listLocalExportJobs(cid);
      return listExports(cid);
    },
    enabled: !!companyId,
  });

  const retryMutation = useMutation({
    mutationFn: async (job: ExportJob) => {
      if (realExports) {
        const local = job as LocalExportJob;
        if (!local.type || !local.params) throw new Error('This export cannot be retried.');
        return runExportAndDownload(
          { type: local.type, format: local.format === 'pdf' ? 'pdf' : 'xlsx', params: local.params },
          {
            onUpdate: (j) =>
              updateLocalExportJob(cid, job.id, {
                status: j.status === 'done' ? 'done' : j.status === 'failed' ? 'failed' : 'running',
                errorMessage: j.error ?? undefined,
              }),
          },
        );
      }
      return retryExportJob(job.id);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['exports', cid] });
      pushToast({ title: 'Export regenerated', message: 'The file is ready to download.', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'Unable to regenerate export.',
        variant: 'error',
      });
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const label = REPORT_TYPES.find((r) => r.value === reportType)?.label ?? reportType;
      const title = customTitle.trim() || `${label} (${TODAY_ISO})`;
      if (realExports) {
        const type = exportTypeForReport(reportType);
        const params = { from: PERIOD_FROM, to: TODAY_ISO, asOf: TODAY_ISO };
        const jobId = `expj-${Date.now()}`;
        const local: LocalExportJob = {
          id: jobId,
          companyId: cid,
          title,
          format: format === 'pdf' ? 'pdf' : 'xlsx',
          reportType,
          type,
          params,
          createdAt: new Date().toISOString(),
          createdBy: 'Current User',
          status: 'queued',
          progress: 0,
        };
        recordLocalExportJob(cid, local);
        try {
          const result = await runExportAndDownload(
            { type, format: format === 'pdf' ? 'pdf' : 'xlsx', params },
            {
              onPreparing: () =>
                pushToast({ title: 'Preparing your file', message: 'The export is being generated.', variant: 'info' }),
              onUpdate: (j) =>
                updateLocalExportJob(cid, jobId, {
                  status: j.status === 'done' ? 'done' : j.status === 'failed' ? 'failed' : 'running',
                  errorMessage: j.error ?? undefined,
                }),
            },
          );
          updateLocalExportJob(cid, jobId, {
            status: 'done',
            progress: 100,
            downloadUrl: 'downloadUrl' in result ? result.downloadUrl : undefined,
          });
        } catch (err) {
          updateLocalExportJob(cid, jobId, {
            status: 'failed',
            errorMessage: err instanceof Error ? err.message : 'Export failed',
          });
          throw err;
        }
        return local;
      }
      return createExportJob(cid, title, format, reportType);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['exports', cid] });
      setDrawerOpen(false);
      setCustomTitle('');
      pushToast({ title: 'Export ready', message: 'Your file download has started.', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'Unable to generate export.',
        variant: 'error',
      });
    },
  });

  const handleDownloadJob = async (job: ExportJob) => {
    const local = job as LocalExportJob;
    if (realExports && local.downloadUrl) {
      triggerDownload(local.downloadUrl, `${job.title}.xlsx`);
      return;
    }
    if (realExports) {
      pushToast({ title: 'Download unavailable', message: 'This export has no stored download link — retry it instead.', variant: 'error' });
      return;
    }
    const key: ReportKey = REPORT_TYPES.some((r) => r.value === job.reportType)
      ? (job.reportType as ReportKey)
      : 'profit-and-loss';
    const report = await generateReport(key, {
      companyId: cid,
      from: PERIOD_FROM,
      to: TODAY_ISO,
    });
    const headers = report.columns.map((c) => c.header);
    const numValueCols = report.columns.length - 1;
    const rows: string[][] = [];
    for (const sec of report.sections) {
      rows.push([sec.title, ...Array(numValueCols).fill('')]);
      for (const r of sec.rows) {
        const vals = [r.col1, r.col2 ?? '0.00', r.col3 ?? '0.00', r.col4 ?? '0.00', r.col5 ?? '0.00'].slice(
          0,
          numValueCols
        );
        rows.push([r.code ? `${r.code} — ${r.label}` : r.label, ...vals]);
      }
      rows.push([sec.totalLabel, ...Array(Math.max(0, numValueCols - 1)).fill(''), sec.totalValue]);
    }
    const safeName = job.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadCsv(`${safeName}.csv`, headers, rows);
    pushToast({ title: 'Download started', message: `${job.title} downloaded.`, variant: 'success' });
  };

  const columns: DataTableColumn<ExportJob>[] = [
    {
      key: 'title',
      header: 'Export Title',
      sortValue: (r) => r.title,
      render: (r) => (
        <div>
          <div className="font-medium text-[#0F172A]">{r.title}</div>
          {r.errorMessage && <div className="text-xs text-[#B91C1C] mt-0.5">{r.errorMessage}</div>}
        </div>
      ),
    },
    {
      key: 'format',
      header: 'Format',
      render: (r) => (
        <span className="text-xs font-mono uppercase px-2 py-0.5 bg-slate-100 border border-[#E2E8F0] rounded text-[#0F172A]">
          {r.format}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Requested',
      sortValue: (r) => r.createdAt,
      render: (r) => (
        <div className="text-xs">
          <div className="text-[#0F172A] tabular-nums">{formatDateTime(r.createdAt)}</div>
          <div className="text-[#64748B]">{r.createdBy}</div>
        </div>
      ),
    },
    {
      key: 'progress',
      header: 'Progress',
      render: (r) => (
        <div className="w-36">
          <div className="flex justify-between text-[11px] text-[#64748B] mb-1 tabular-nums">
            <span>{r.progress}%</span>
            <span>{r.fileSize ?? '—'}</span>
          </div>
          <div className="h-1.5 w-full bg-slate-100 rounded overflow-hidden">
            <div
              className={`h-full ${
                r.status === 'failed'
                  ? 'bg-[#B91C1C]'
                  : r.status === 'done'
                    ? 'bg-[#15803D]'
                    : 'bg-[#1E5AA8]'
              }`}
              style={{ width: `${r.progress}%` }}
            />
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status,
      render: (r) => <StatusChip status={r.status} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Exports"
        subtitle="Generated financial packs, Excel workbooks, and TRA tax schedules"
        primaryAction={
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            <Plus className="w-4 h-4" />
            <span>New Export</span>
          </button>
        }
      />

      <DataTable
        rows={exportsList}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        emptyTitle="No export jobs yet"
        emptyDescription="Queue a report export from any Financial Report or click New Export."
        rowActions={(job) => (
          <div className="inline-flex items-center justify-end gap-1.5">
            {job.status === 'done' && (
              <button
                type="button"
                onClick={() => handleDownloadJob(job)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1E5AA8] bg-[#DBEAFE]/50 hover:bg-[#DBEAFE] rounded-[6px]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            )}
            {job.status === 'failed' && (
              <button
                type="button"
                disabled={retryMutation.isPending}
                onClick={() => retryMutation.mutate(job)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#B45309] bg-[#FEF3C7] hover:bg-amber-200 rounded-[6px]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Queue Financial Export"
        subtitle="Generate an audit-ready report workbook"
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="exp-report" className="block text-xs font-medium text-[#0F172A] mb-1">
              Report Type
            </label>
            <select
              id="exp-report"
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportKey)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              {REPORT_TYPES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="exp-format" className="block text-xs font-medium text-[#0F172A] mb-1">
              File Format
            </label>
            <select
              id="exp-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as 'xlsx' | 'pdf' | 'csv')}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="xlsx">Excel (.xlsx)</option>
              {realExports ? (
                <option value="pdf">PDF Document (.pdf)</option>
              ) : (
                <option value="csv">CSV (.csv)</option>
              )}
            </select>
          </div>

          <div>
            <label htmlFor="exp-title" className="block text-xs font-medium text-[#0F172A] mb-1">
              Custom Label (optional)
            </label>
            <input
              id="exp-title"
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="e.g. Q4 Board Review Pack"
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={createMutation.isPending}
              onClick={() => createMutation.mutate()}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              {createMutation.isPending ? 'Generating...' : 'Generate Export'}
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
