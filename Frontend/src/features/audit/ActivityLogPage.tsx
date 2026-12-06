import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { auditEntityTypeFor, getEntityHistory, listAuditLogs } from '../../api/audit';
import type { AuditLogEntry } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { FilterBar } from '../../components/FilterBar';
import { PageHeader } from '../../components/PageHeader';
import { formatDateTime } from '../../lib/dates';

const ACTION_BADGE: Record<string, string> = {
  create: 'bg-slate-100 text-slate-700 border-slate-200',
  update: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200',
  post: 'bg-[#DBEAFE] text-[#1D4ED8] border-blue-200',
  approve: 'bg-[#DCFCE7] text-[#15803D] border-green-200',
  pay: 'bg-[#DCFCE7] text-[#15803D] border-green-200',
  void: 'bg-[#FEE2E2] text-[#B91C1C] border-red-200',
  reconcile: 'bg-[#DCFCE7] text-[#15803D] border-green-200',
  lock_period: 'bg-[#FEF3C7] text-[#B45309] border-amber-200',
};

export function ActivityLogPage() {
  const { companyId } = useAuth();
  const [userSearch, setUserSearch] = useState('');
  const [recordType, setRecordType] = useState('all');
  const [action, setAction] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);

  const { data: logs = [], isLoading, error, refetch } = useQuery({
    queryKey: ['audit-logs', companyId, userSearch, recordType, action, dateFilter],
    queryFn: () =>
      listAuditLogs({
        companyId: companyId || 'comp-mlima',
        user: userSearch || undefined,
        recordType,
        action,
        date: dateFilter || undefined,
      }),
    enabled: !!companyId,
  });

  // Entity history powers the diff drawer — GET /audit/history/:type/:id
  const historyQuery = useQuery({
    queryKey: ['audit-history', selected?.recordType, selected?.recordId],
    queryFn: () =>
      getEntityHistory(auditEntityTypeFor(selected!.recordType), selected!.recordId),
    enabled: !!selected?.recordId && !!selected.recordType,
    retry: 1,
  });

  const columns: DataTableColumn<AuditLogEntry>[] = [
    {
      key: 'timestamp',
      header: 'Date & Time',
      sortValue: (r) => r.timestamp,
      render: (r) => <span className="text-xs text-[#64748B] tabular-nums whitespace-nowrap">{formatDateTime(r.timestamp)}</span>,
    },
    {
      key: 'userName',
      header: 'User',
      sortValue: (r) => r.userName,
      render: (r) => <span className="font-medium text-[#0F172A]">{r.userName}</span>,
    },
    {
      key: 'recordType',
      header: 'Record Type',
      sortValue: (r) => r.recordType,
      render: (r) => (
        <span className="text-xs font-medium text-[#0F2A43] bg-slate-100 px-2 py-0.5 rounded">
          {r.recordType}
        </span>
      ),
    },
    {
      key: 'recordLabel',
      header: 'Record',
      render: (r) => <span className="font-mono text-xs text-[#1E5AA8]">{r.recordLabel}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <span
          className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border capitalize ${
            ACTION_BADGE[r.action] ?? 'bg-slate-100 text-slate-700 border-slate-200'
          }`}
        >
          {r.action.replace('_', ' ')}
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Summary',
      render: (r) => <span className="text-sm text-[#0F172A]">{r.summary}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Activity Log"
        subtitle="Immutable audit trail of every financial creation, posting, approval, payment, and period lock"
      />

      <FilterBar
        searchValue={userSearch}
        onSearchChange={setUserSearch}
        searchPlaceholder="Filter by user name..."
      >
        <select
          aria-label="Filter by record type"
          value={recordType}
          onChange={(e) => setRecordType(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All Record Types</option>
          <option value="Invoice">Invoice</option>
          <option value="Bill">Bill</option>
          <option value="Expense">Expense</option>
          <option value="CashVoucher">Cash Voucher</option>
          <option value="JournalEntry">Journal Entry</option>
          <option value="PayrollRun">Payroll Run</option>
          <option value="Reconciliation">Reconciliation</option>
          <option value="Project">Project</option>
          <option value="Company">Company</option>
        </select>

        <select
          aria-label="Filter by action"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
        >
          <option value="all">All Actions</option>
          <option value="create">Create</option>
          <option value="update">Update</option>
          <option value="post">Post</option>
          <option value="approve">Approve</option>
          <option value="pay">Pay</option>
          <option value="void">Void</option>
          <option value="reconcile">Reconcile</option>
          <option value="lock_period">Lock Period</option>
        </select>

        <input
          type="date"
          aria-label="Filter by date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="h-9 px-2.5 text-sm tabular-nums bg-white border border-[#E2E8F0] rounded-[6px]"
        />

        {(userSearch || recordType !== 'all' || action !== 'all' || dateFilter) && (
          <button
            type="button"
            onClick={() => {
              setUserSearch('');
              setRecordType('all');
              setAction('all');
              setDateFilter('');
            }}
            className="h-9 px-3 text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
          >
            Clear filters
          </button>
        )}
      </FilterBar>

      <DataTable
        rows={logs}
        columns={columns}
        getRowKey={(r) => r.id}
        onRowClick={(r) => setSelected(r)}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        emptyTitle="No audit events match your filters"
        rowActions={(r) => (
          <button
            type="button"
            onClick={() => setSelected(r)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1E5AA8] hover:bg-[#DBEAFE]/50 rounded-[6px]"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Diff</span>
          </button>
        )}
      />

      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `What Changed — ${selected.recordLabel}` : 'What Changed'}
        subtitle={selected ? `${selected.userName} · ${formatDateTime(selected.timestamp)}` : undefined}
        widthClass="max-w-xl"
      >
        {selected && (
          <div className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-[#E2E8F0] rounded-[6px] text-sm">
              <div className="text-xs text-[#64748B] mb-1">Summary</div>
              <div className="font-medium text-[#0F172A]">{selected.summary}</div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748B] mb-2">
                Field Changes
              </h3>
              {historyQuery.isLoading ? (
                <div className="text-sm text-[#64748B] py-4 border border-[#E2E8F0] rounded-[6px] text-center">
                  Loading change history…
                </div>
              ) : historyQuery.error ? (
                <div className="text-sm text-[#B91C1C] py-4 border border-red-200 bg-red-50/40 rounded-[6px] text-center">
                  Could not load the entity history.
                </div>
              ) : selected.changes.length === 0 ? (
                <div className="text-sm text-[#64748B] py-4 border border-[#E2E8F0] rounded-[6px] text-center">
                  No field-level diff recorded for this event.
                </div>
              ) : (
                <div className="border border-[#E2E8F0] rounded-[6px] overflow-hidden">
                  <table className="w-full text-sm border-collapse">
                    <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">Field</th>
                        <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">Before</th>
                        <th className="px-3 py-2 text-left text-xs font-semibold text-[#64748B]">After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {selected.changes.map((c, idx) => (
                        <tr key={idx} className="h-[40px]">
                          <td className="px-3 py-2 font-mono text-xs text-[#0F2A43]">{c.field}</td>
                          <td className="px-3 py-2 text-xs text-[#B91C1C] bg-red-50/40">{c.before}</td>
                          <td className="px-3 py-2 text-xs text-[#15803D] bg-green-50/40 font-medium">{c.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {(historyQuery.data?.length ?? 0) > 1 && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748B] mb-2">
                  History for this record
                </h3>
                <div className="border border-[#E2E8F0] rounded-[6px] divide-y divide-[#E2E8F0]">
                  {historyQuery.data!.map((h) => (
                    <div key={h.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#0F172A] capitalize">
                        {h.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-[#64748B] tabular-nums">
                        {h.userName} · {formatDateTime(h.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
