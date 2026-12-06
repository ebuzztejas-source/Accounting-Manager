import { useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { getApiLogs } from '../../api/client';
import { PageHeader } from '../../components/PageHeader';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/dates';

export function DebugLogsPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState('calls');
  const [snapshot, setSnapshot] = useState(() => getApiLogs());

  const refresh = () => setSnapshot(getApiLogs());

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      pushToast({ title: 'Logs copied to clipboard', variant: 'success' });
    } catch {
      pushToast({ title: 'Clipboard unavailable', variant: 'error' });
    }
  };

  const rows = tab === 'errors' ? snapshot.errors : snapshot.calls;

  return (
    <div>
      <PageHeader
        title="Developer Request & Error Logs"
        subtitle="Session ring buffer capturing the last 200 API calls and last 50 failed requests"
        secondaryActions={
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            <RefreshCw className="w-4 h-4 text-[#64748B]" />
            <span>Refresh</span>
          </button>
        }
        primaryAction={
          <button
            type="button"
            onClick={copyLogs}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
          >
            <Copy className="w-4 h-4" />
            <span>Copy logs</span>
          </button>
        }
      />

      <Tabs
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'calls', label: 'API Calls', count: snapshot.calls.length },
          { id: 'errors', label: 'Errors', count: snapshot.errors.length },
        ]}
      />

      <div className="card-surface overflow-hidden">
        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-slate-50 border-b border-[#E2E8F0]">
              <tr>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Time</th>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Method</th>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">URL</th>
                <th className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Status</th>
                <th className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Duration</th>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Request ID</th>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Cache</th>
                <th className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] bg-white">
              {rows.length === 0 ? (
                <tr className="h-[40px]">
                  <td colSpan={8} className="px-3.5 py-6 text-center text-sm text-[#64748B]">
                    No entries recorded in this session buffer.
                  </td>
                </tr>
              ) : (
                rows.map((entry) => (
                  <tr key={entry.id} className="h-[40px] hover:bg-[#F1F5F9]">
                    <td className="px-3.5 py-2 text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                      {formatDateTime(entry.timestamp)}
                    </td>
                    <td className="px-3.5 py-2 font-mono text-xs font-semibold text-[#0F2A43]">
                      {entry.method}
                    </td>
                    <td className="px-3.5 py-2 font-mono text-xs text-[#0F172A] max-w-xs truncate">
                      {entry.url}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums">
                      <span
                        className={`px-2 py-0.5 text-xs font-medium rounded ${
                          entry.status >= 400
                            ? 'bg-[#FEE2E2] text-[#B91C1C]'
                            : 'bg-[#DCFCE7] text-[#15803D]'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-xs text-[#64748B]">
                      {entry.durationMs}ms
                    </td>
                    <td className="px-3.5 py-2 font-mono text-xs text-[#64748B]">
                      {entry.requestId}
                    </td>
                    <td className="px-3.5 py-2">
                      {entry.cacheStatus ? (
                        <span className="px-2 py-0.5 text-[11px] font-mono font-medium rounded bg-[#FEF3C7] text-[#B45309] border border-amber-200">
                          X-Cache: {entry.cacheStatus}
                        </span>
                      ) : (
                        <span className="text-xs text-[#CBD5E1]">—</span>
                      )}
                    </td>
                    <td className="px-3.5 py-2 text-xs text-[#B91C1C]">
                      {entry.errorMessage ?? '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
