import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileImage, FileText, LayoutGrid, List, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { getAttachmentDownloadUrl } from '../../api/attachments';
import { listProjectSites, listProjects } from '../../api/projects';
import { listReceipts } from '../../api/receipts';
import type { ReceiptLibraryItem } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { EmptyState } from '../../components/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner';
import { FilterBar } from '../../components/FilterBar';
import { MoneyCell } from '../../components/MoneyCell';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { formatDate } from '../../lib/dates';
import { formatTZS } from '../../lib/money';

export function ReceiptsLibraryPage() {
  const { companyId } = useAuth();
  const navigate = useNavigate();

  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [supplier, setSupplier] = useState('');
  const [projectId, setProjectId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [minAmount, setMinAmount] = useState('0.00');
  const [maxAmount, setMaxAmount] = useState('0.00');
  const [documentType, setDocumentType] = useState<'all' | ReceiptLibraryItem['documentType']>('all');

  const [selected, setSelected] = useState<ReceiptLibraryItem | null>(null);
  const [zoom, setZoom] = useState(1);

  const { data: projects = [] } = useQuery({
    queryKey: ['projects-filter', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const selectedProject = projects.find((p) => p.id === projectId);
  const { data: projectSites = [] } = useQuery({
    queryKey: ['project-sites', companyId, projectId],
    queryFn: () => listProjectSites(projectId),
    enabled: !!companyId && !!projectId,
  });

  const { data: receipts = [], isLoading, error, refetch } = useQuery({
    queryKey: ['receipts', companyId, search, fromDate, toDate, supplier, projectId, siteId, minAmount, maxAmount, documentType],
    queryFn: () =>
      listReceipts({
        companyId: companyId || 'comp-mlima',
        search,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        supplier: supplier || undefined,
        projectId: projectId || undefined,
        siteId: siteId || undefined,
        minAmount: Number(minAmount) > 0 ? minAmount : undefined,
        maxAmount: Number(maxAmount) > 0 ? maxAmount : undefined,
        documentType,
      }),
    enabled: !!companyId,
  });

  const openDocument = (item: ReceiptLibraryItem) => {
    if (item.documentType === 'bill') navigate(`/purchases/bills/${item.documentId}`);
    else if (item.documentType === 'expense') navigate(`/expenses/${item.documentId}`);
    else if (item.documentType === 'cash_voucher') navigate(`/cash-vouchers/${item.documentId}`);
    else if (item.documentType === 'payroll_run') navigate(`/payroll/runs/${item.documentId}`);
    else setSelected(item);
  };

  const columns: DataTableColumn<ReceiptLibraryItem>[] = [
    {
      key: 'date',
      header: 'Date',
      sortValue: (r) => r.date,
      render: (r) => <span className="tabular-nums whitespace-nowrap">{formatDate(r.date)}</span>,
    },
    {
      key: 'doc',
      header: 'Document',
      render: (r) => (
        <div>
          <div className="font-medium text-[#1E5AA8]">{r.documentNumber}</div>
          <div className="text-[11px] text-[#64748B] capitalize">{r.documentType.replace('_', ' ')}</div>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier / Payee',
      render: (r) => r.supplierName,
    },
    {
      key: 'project',
      header: 'Project / Site',
      render: (r) => (
        <div>
          <div>{r.projectName}</div>
          {r.siteName && <div className="text-xs text-[#64748B]">{r.siteName}</div>}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold" />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Receipts Library"
        subtitle="Central TRA EFD receipt archive linked to bills, expenses, and cash vouchers"
        primaryAction={
          <div className="inline-flex rounded-[6px] border border-[#E2E8F0] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[4px] ${
                viewMode === 'grid' ? 'bg-[#1E5AA8] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[4px] ${
                viewMode === 'table' ? 'bg-[#1E5AA8] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table
            </button>
          </div>
        }
      />

      <FilterBar searchValue={search} onSearchChange={setSearch} searchPlaceholder="Search file, doc #, supplier...">
        <input
          type="date"
          aria-label="From date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
        />
        <input
          type="date"
          aria-label="To date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
        />
        <input
          type="text"
          aria-label="Supplier filter"
          placeholder="Supplier..."
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          className="h-9 px-2.5 w-32 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
        />
        <select
          aria-label="Project filter"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setSiteId('');
          }}
          className="h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {selectedProject && (
          <select
            aria-label="Site filter"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            className="h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
          >
            <option value="">All sites</option>
            {projectSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <div className="w-28">
          <MoneyInput ariaLabel="Minimum amount" placeholder="Min TZS" value={minAmount} onChange={setMinAmount} />
        </div>
        <div className="w-28">
          <MoneyInput ariaLabel="Maximum amount" placeholder="Max TZS" value={maxAmount} onChange={setMaxAmount} />
        </div>
        <select
          aria-label="Document type"
          value={documentType}
          onChange={(e) => setDocumentType(e.target.value as typeof documentType)}
          className="h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All types</option>
          <option value="bill">Bills</option>
          <option value="expense">Expenses</option>
          <option value="cash_voucher">Cash Vouchers</option>
          <option value="payment">Payments</option>
          <option value="bank_transfer">Bank Transfers</option>
          <option value="payroll_run">Payroll Runs</option>
          <option value="cash_requirement">Cash Requirements</option>
          <option value="salary_advance">Salary Advances</option>
        </select>
      </FilterBar>

      {error ? (
        <ErrorBanner error={error} onRetry={() => refetch()} />
      ) : viewMode === 'table' ? (
        <DataTable
          rows={receipts}
          columns={columns}
          getRowKey={(r) => r.id}
          loading={isLoading}
          onRowClick={(r) => {
            setSelected(r);
            setZoom(1);
          }}
          emptyTitle="No matching receipts"
          emptyDescription="Adjust your filters or upload receipts when recording bills and expenses."
        />
      ) : isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="h-60 w-full" />
          ))}
        </div>
      ) : receipts.length === 0 ? (
        <EmptyState
          title="No matching receipts"
          description="Try clearing your date or amount filters, or record a new bill with a receipt."
          actionLabel="Record Bill"
          onAction={() => navigate('/purchases/bills/new')}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {receipts.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSelected(item);
                setZoom(1);
              }}
              className="card-surface overflow-hidden text-left hover:border-[#1E5AA8] transition-colors flex flex-col"
            >
              <div className="h-44 bg-slate-50 border-b border-[#E2E8F0] flex items-center justify-center p-2 overflow-hidden">
                {item.mimeType?.startsWith('image/') && item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.fileName}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : item.mimeType === 'application/pdf' ? (
                  <div className="flex flex-col items-center gap-1.5 text-[#B91C1C]">
                    <FileText className="w-12 h-12" strokeWidth={1.5} />
                    <span className="text-[10px] font-bold tracking-widest">PDF</span>
                  </div>
                ) : item.mimeType?.startsWith('image/') ? (
                  <div className="flex flex-col items-center gap-1.5 text-[#1E5AA8]">
                    <FileImage className="w-12 h-12" strokeWidth={1.5} />
                    <span className="text-[10px] font-bold tracking-widest">IMAGE</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-[#64748B]">
                    <FileText className="w-12 h-12" strokeWidth={1.5} />
                    <span className="text-[10px] font-bold tracking-widest">FILE</span>
                  </div>
                )}
              </div>
              <div className="p-3 space-y-1 flex-1 w-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1E5AA8] truncate">{item.documentNumber}</span>
                  <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">{formatDate(item.date)}</span>
                </div>
                <div className="text-xs font-medium text-[#0F172A] truncate">{item.supplierName}</div>
                <div className="text-[11px] text-[#64748B] truncate">{item.projectName}</div>
                <div className="text-xs font-semibold text-[#0F172A] tabular-nums pt-1">{formatTZS(item.amount)}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      <Drawer
        open={!!selected}
        title={selected?.documentNumber ?? 'Receipt Preview'}
        subtitle={selected ? `${selected.supplierName} · ${formatDate(selected.date)}` : undefined}
        onClose={() => setSelected(null)}
        widthClass="max-w-xl"
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
                  className="p-1.5 border border-[#E2E8F0] rounded-[6px] hover:bg-slate-50"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs tabular-nums text-[#64748B] w-12 text-center">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.25, z + 0.25))}
                  className="p-1.5 border border-[#E2E8F0] rounded-[6px] hover:bg-slate-50"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const url = await getAttachmentDownloadUrl(selected.id);
                      window.open(url, '_blank', 'noopener');
                    } catch {
                      // download URL failure is non-fatal; user can retry
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => openDocument(selected)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Linked Document
                </button>
              </div>
            </div>

            <div className="border border-[#E2E8F0] rounded-[6px] bg-slate-50 p-3 overflow-auto max-h-[420px] flex justify-center">
              {selected.mimeType?.startsWith('image/') && selected.previewUrl ? (
                <img
                  src={selected.previewUrl}
                  alt={selected.fileName}
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
                  className="transition-transform max-w-full"
                />
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                  {selected.mimeType === 'application/pdf' ? (
                    <FileText className="w-14 h-14 text-[#B91C1C]" strokeWidth={1.5} />
                  ) : (
                    <FileImage className="w-14 h-14 text-[#1E5AA8]" strokeWidth={1.5} />
                  )}
                  <div className="text-sm font-medium text-[#0F172A]">{selected.fileName}</div>
                  <div className="text-xs text-[#64748B]">
                    {selected.mimeType === 'application/pdf' ? 'PDF document' : 'Image'} — download to view
                  </div>
                </div>
              )}
            </div>

            <div className="card-surface p-3.5 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-[#64748B]">Document Type</span>
                <span className="font-medium capitalize">{selected.documentType.replace('_', ' ')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Supplier / Payee</span>
                <span className="font-medium">{selected.supplierName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Project</span>
                <span className="font-medium">{selected.projectName}</span>
              </div>
              {selected.siteName && (
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Site</span>
                  <span>{selected.siteName}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#E2E8F0] pt-2">
                <span className="text-[#64748B]">Total Amount</span>
                <span className="font-semibold tabular-nums">{formatTZS(selected.amount)}</span>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
