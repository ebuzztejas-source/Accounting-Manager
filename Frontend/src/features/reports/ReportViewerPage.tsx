import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import {
  exportTypeForReport,
  isExportableReport,
  runExportAndDownload,
} from '../../api/exports';
import { listProjectSites, listProjects } from '../../api/projects';
import { generateReport, type ReportKey, type ReportRow } from '../../api/reports';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { TableSkeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { downloadCsv } from '../../lib/csv';
import { formatDate, TODAY_ISO, yearRange } from '../../lib/dates';
import { YearFilter } from '../../components/YearFilter';

const REPORT_KEYS: Array<{ key: ReportKey; label: string }> = [
  { key: 'profit-and-loss', label: 'Profit and Loss' },
  { key: 'balance-sheet', label: 'Balance Sheet' },
  { key: 'trial-balance', label: 'Trial Balance' },
  { key: 'vat-report', label: 'TRA VAT Report (18%)' },
  { key: 'receivables-ageing', label: 'Receivables Ageing' },
  { key: 'payables-ageing', label: 'Payables Ageing' },
  { key: 'balances-owed', label: 'Balances Owed' },
  { key: 'cash-position', label: 'Cash Position' },
];

type PeriodPreset = 'this_month' | 'q4_2026' | 'ytd_2026' | 'custom';

const PERIODS: Record<Exclude<PeriodPreset, 'custom'>, { from: string; to: string; label: string }> = {
  this_month: {
    from: `${TODAY_ISO.slice(0, 7)}-01`,
    to: TODAY_ISO,
    label: 'This Month',
  },
  q4_2026: { from: '2026-10-01', to: '2026-12-31', label: 'Q4 2026 (Oct – Dec)' },
  ytd_2026: { from: '2026-01-01', to: TODAY_ISO, label: 'Year to Date 2026' },
};

function isValidReportKey(val: string | undefined): val is ReportKey {
  return REPORT_KEYS.some((r) => r.key === val);
}

export function ReportViewerPage() {
  const { reportKey: rawKey } = useParams<{ reportKey: string }>();
  const navigate = useNavigate();
  const { companyId } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const reportKey: ReportKey = isValidReportKey(rawKey) ? rawKey : 'profit-and-loss';

  // Filters live in the URL — reports are bookmarkable/shareable.
  const from = searchParams.get('from') ?? PERIODS.this_month.from;
  const to = searchParams.get('to') ?? PERIODS.this_month.to;
  const projectId = searchParams.get('projectId') ?? '';
  const siteId = searchParams.get('siteId') ?? '';

  const preset: PeriodPreset = useMemo(() => {
    for (const [k, v] of Object.entries(PERIODS)) {
      if (v.from === from && v.to === to) return k as PeriodPreset;
    }
    return 'custom';
  }, [from, to]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: false });
  };

  const applyPreset = (p: PeriodPreset) => {
    if (p === 'custom') return;
    const next = new URLSearchParams(searchParams);
    next.set('from', PERIODS[p].from);
    next.set('to', PERIODS[p].to);
    setSearchParams(next);
  };

  const { data: projects = [] } = useQuery({
    queryKey: ['projects', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId),
    [projects, projectId]
  );

  const { data: projectSites = [] } = useQuery({
    queryKey: ['project-sites', companyId, projectId],
    queryFn: () => listProjectSites(projectId),
    enabled: !!companyId && !!projectId,
  });

  const reportQuery = useQuery({
    queryKey: ['report', companyId, reportKey, from, to, projectId, siteId],
    queryFn: () =>
      generateReport(reportKey, {
        companyId: companyId || 'comp-mlima',
        from,
        to,
        projectId: projectId || undefined,
        siteId: siteId || undefined,
      }),
    enabled: !!companyId,
  });

  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  const exportParams = () => ({
    from,
    to,
    asOf: to,
    projectId: projectId || undefined,
    siteId: siteId || undefined,
  });

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    if (exporting) return;
    setExporting(format);
    try {
      await runExportAndDownload(
        { type: exportTypeForReport(reportKey), format, params: exportParams() },
        {
          onPreparing: () =>
            pushToast({ title: 'Preparing your file', message: 'The export is being generated — this can take a moment.', variant: 'info' }),
        },
      );
      pushToast({ title: 'Export ready', message: 'Your file download has started.', variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Export failed',
        message: err instanceof Error ? err.message : 'Unable to generate the export.',
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const report = reportQuery.data;

  const getRowCols = (row: ReportRow, numValueCols: number): string[] => {
    const all = [row.col1, row.col2 ?? '0.00', row.col3 ?? '0.00', row.col4 ?? '0.00', row.col5 ?? '0.00'];
    return all.slice(0, numValueCols);
  };

  const handleDownloadCsv = () => {
    if (!report) return;
    const headers = report.columns.map((c) => c.header);
    const numValueCols = report.columns.length - 1;
    const csvRows: string[][] = [];

    for (const sec of report.sections) {
      csvRows.push([sec.title, ...Array(numValueCols).fill('')]);
      for (const row of sec.rows) {
        const label = row.code ? `${row.code} — ${row.label}` : row.label;
        csvRows.push([label, ...getRowCols(row, numValueCols)]);
      }
      csvRows.push([
        sec.totalLabel,
        ...Array(Math.max(0, numValueCols - 1)).fill(''),
        sec.totalValue,
      ]);
    }
    if (report.summaryLabel && report.summaryValue !== undefined) {
      csvRows.push([
        report.summaryLabel,
        ...Array(Math.max(0, numValueCols - 1)).fill(''),
        report.summaryValue,
      ]);
    }

    downloadCsv(`${report.key}-${from}_${to}-${TODAY_ISO}.csv`, headers, csvRows);
    pushToast({ title: 'CSV downloaded', variant: 'success' });
  };

  const handlePrint = () => {
    window.print();
  };

  const periodLabel = preset === 'custom'
    ? `${formatDate(from)} – ${formatDate(to)}`
    : PERIODS[preset as Exclude<PeriodPreset, 'custom'>].label;

  return (
    <div>
      <PageHeader
        title={report?.title ?? 'Financial Report'}
        subtitle={report?.subtitle ?? 'Construction accounting statement'}
        backTo="/reports"
        backLabel="All Reports"
        secondaryActions={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={!report}
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-[#64748B]" />
              <span>Export CSV</span>
            </button>
            {isExportableReport(reportKey) && (
              <>
                <button
                  type="button"
                  disabled={!report || exporting !== null}
                  onClick={() => handleExport('xlsx')}
                  className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#0E9F8E]" />
                  <span>{exporting === 'xlsx' ? 'Preparing…' : 'Export Excel'}</span>
                </button>
                <button
                  type="button"
                  disabled={!report || exporting !== null}
                  onClick={() => handleExport('pdf')}
                  className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px] disabled:opacity-50"
                >
                  <FileText className="w-4 h-4 text-[#B91C1C]" />
                  <span>{exporting === 'pdf' ? 'Preparing…' : 'Export PDF'}</span>
                </button>
              </>
            )}
          </div>
        }
        primaryAction={
          <button
            type="button"
            disabled={!report}
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>Print / PDF</span>
          </button>
        }
      />

      <FilterBar>
        <div className="flex flex-wrap items-center gap-2.5 w-full">
          <div>
            <label htmlFor="report-switcher" className="sr-only">
              Report Type
            </label>
            <select
              id="report-switcher"
              value={reportKey}
              onChange={(e) => navigate(`/reports/${e.target.value}${window.location.search}`)}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none font-medium"
            >
              {REPORT_KEYS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="report-period" className="sr-only">
              Period
            </label>
            <select
              id="report-period"
              value={preset}
              onChange={(e) => applyPreset(e.target.value as PeriodPreset)}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none"
            >
              <option value="this_month">This Month</option>
              <option value="q4_2026">Q4 2026</option>
              <option value="ytd_2026">Year to Date 2026</option>
              <option value="custom" disabled>
                Custom range
              </option>
            </select>
          </div>

          <div>
            <label htmlFor="report-year" className="sr-only">
              Year
            </label>
            <YearFilter
              value={
                /^\d{4}-01-01$/.test(from) &&
                from.slice(0, 4) === to.slice(0, 4) &&
                to.endsWith('-12-31')
                  ? Number(from.slice(0, 4))
                  : null
              }
              onChange={(y) => {
                if (!y) return;
                const r = yearRange(y);
                const next = new URLSearchParams(searchParams);
                next.set('from', r.from);
                next.set('to', r.to);
                setSearchParams(next);
              }}
            />
          </div>

          <div>
            <label htmlFor="report-from" className="sr-only">
              From date
            </label>
            <input
              id="report-from"
              type="date"
              aria-label="From date"
              value={from}
              onChange={(e) => setParam('from', e.target.value)}
              className="h-9 px-2.5 text-sm tabular-nums bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="report-to" className="sr-only">
              To date
            </label>
            <input
              id="report-to"
              type="date"
              aria-label="To date"
              value={to}
              onChange={(e) => setParam('to', e.target.value)}
              className="h-9 px-2.5 text-sm tabular-nums bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="report-project" className="sr-only">
              Project
            </label>
            <select
              id="report-project"
              value={projectId}
              onChange={(e) => {
                setParam('projectId', e.target.value);
                setParam('siteId', '');
              }}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none"
            >
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="report-site" className="sr-only">
              Site
            </label>
            <select
              id="report-site"
              disabled={!selectedProject || projectSites.length === 0}
              value={siteId}
              onChange={(e) => setParam('siteId', e.target.value)}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] focus:border-[#1E5AA8] focus:outline-none disabled:bg-slate-50 disabled:text-[#64748B]"
            >
              <option value="">All Sites</option>
              {projectSites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {report?.balanced !== undefined && (
            <div className="ml-auto">
              {report.balanced ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border bg-[#DCFCE7] text-[#15803D] border-green-200">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Balanced</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border bg-[#FEE2E2] text-[#B91C1C] border-red-200">
                  Out of Balance
                </span>
              )}
            </div>
          )}
        </div>
      </FilterBar>

      {reportQuery.isLoading && <TableSkeleton rows={8} cols={3} />}
      {reportQuery.error && <ErrorBanner error={reportQuery.error} onRetry={() => reportQuery.refetch()} />}

      {report && (
        <div className="card-surface p-5 print-container">
          <PrintLetterhead documentTitle={report.title} />

          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-[#E2E8F0]">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">{report.title}</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Period: {periodLabel}
                {selectedProject ? ` · Project: ${selectedProject.name}` : ' · All Projects'}
                {siteId && selectedProject
                  ? ` · Site: ${selectedProject.sites.find((s) => s.id === siteId)?.name ?? ''}`
                  : ''}
              </p>
            </div>
            <div className="text-xs text-[#64748B] tabular-nums">
              Generated {formatDate(TODAY_ISO)}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  {report.columns.map((col, idx) => (
                    <th
                      key={idx}
                      className={`px-3.5 py-2.5 text-xs font-semibold text-[#64748B] whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {report.sections.map((section) => {
                  const numValueCols = report.columns.length - 1;
                  return (
                    <ReportSectionRows
                      key={section.title}
                      title={section.title}
                      rows={section.rows}
                      totalLabel={section.totalLabel}
                      totalValue={section.totalValue}
                      colCount={report.columns.length}
                      numValueCols={numValueCols}
                    />
                  );
                })}
              </tbody>
              {report.summaryLabel && report.summaryValue !== undefined && (
                <tfoot>
                  <tr className="bg-[#0F2A43] text-white h-[44px]">
                    <td
                      colSpan={Math.max(1, report.columns.length - 1)}
                      className="px-3.5 py-2.5 text-sm font-semibold"
                    >
                      {report.summaryLabel}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                      <MoneyCell amount={report.summaryValue} className="text-white font-bold" />
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ReportSectionRows({
  title,
  rows,
  totalLabel,
  totalValue,
  colCount,
  numValueCols,
}: {
  title: string;
  rows: ReportRow[];
  totalLabel: string;
  totalValue: string;
  colCount: number;
  numValueCols: number;
}) {
  return (
    <>
      <tr className="bg-slate-50/70">
        <td colSpan={colCount} className="px-3.5 py-2 text-xs font-semibold uppercase tracking-wide text-[#0F2A43]">
          {title}
        </td>
      </tr>
      {rows.length === 0 ? (
        <tr className="h-[40px]">
          <td colSpan={colCount} className="px-3.5 py-2 text-xs text-[#64748B]">
            No transactions matching selected filters.
          </td>
        </tr>
      ) : (
        rows.map((row, idx) => {
          const values = [row.col1, row.col2 ?? '0.00', row.col3 ?? '0.00', row.col4 ?? '0.00', row.col5 ?? '0.00'].slice(
            0,
            numValueCols
          );
          return (
            <tr key={`${title}-${idx}`} className="h-[40px] hover:bg-[#F1F5F9]">
              <td className="px-3.5 py-2 text-[#0F172A]">
                {row.code && (
                  <span className="text-xs font-mono text-[#64748B] mr-2 tabular-nums">{row.code}</span>
                )}
                <span className={row.isSubtotal ? 'font-semibold' : undefined}>{row.label}</span>
              </td>
              {values.map((val, cIdx) => (
                <td key={cIdx} className="px-3.5 py-2 text-right tabular-nums">
                  <MoneyCell amount={val} emphasizeNegative />
                </td>
              ))}
            </tr>
          );
        })
      )}
      <tr className="h-[40px] bg-slate-50/50 font-semibold border-t border-[#CBD5E1]">
        <td colSpan={Math.max(1, colCount - 1)} className="px-3.5 py-2 text-sm text-[#0F172A]">
          {totalLabel}
        </td>
        <td className="px-3.5 py-2 text-right tabular-nums text-[#0F172A]">
          <MoneyCell amount={totalValue} emphasizeNegative />
        </td>
      </tr>
    </>
  );
}
