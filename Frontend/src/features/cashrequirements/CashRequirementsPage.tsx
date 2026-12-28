import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Link2, Paperclip, X, Zap } from 'lucide-react';
import { getActiveCompany } from '../../api/companies';
import {
  approveCashRequirement,
  convertCashRequirement,
  listCashRequirements,
  rejectCashRequirement,
} from '../../api/cashRequirements';
import type { CashRequirement } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { EntityAttachmentsDialog } from '../../components/EntityAttachmentsDialog';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { YearFilter } from '../../components/YearFilter';
import { useToast } from '../../components/Toast';
import { formatDate } from '../../lib/dates';

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'converted', label: 'Converted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function CashRequirementsPage() {
  const { companyId, can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [statusFilter, setStatusFilter] = useState('');
  const [year, setYear] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState<CashRequirement | null>(null);
  const [confirmReject, setConfirmReject] = useState<CashRequirement | null>(null);
  const [confirmConvert, setConfirmConvert] = useState<CashRequirement | null>(null);
  const [attTarget, setAttTarget] = useState<CashRequirement | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ['cash-requirements', companyId, statusFilter, year],
    queryFn: () =>
      listCashRequirements({
        status: statusFilter || undefined,
        year: year ?? undefined,
        limit: 200,
      }),
    enabled: !!companyId,
  });

  const items = query.data ?? [];

  const companyQuery = useQuery({
    queryKey: [companyId, 'company'],
    queryFn: () => getActiveCompany(companyId || ''),
    enabled: !!companyId,
  });
  const requestToken = companyQuery.data?.requestToken ?? null;
  const requestLink = requestToken
    ? `${window.location.origin}/request?t=${requestToken}`
    : null;

  const copyLink = async () => {
    if (!requestLink) return;
    try {
      await navigator.clipboard.writeText(requestLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['cash-requirements'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    ]);

  const handleApprove = async () => {
    if (!confirmApprove) return;
    setBusy(true);
    try {
      await approveCashRequirement(confirmApprove.id);
      pushToast({ title: `${confirmApprove.requirementNo} approved`, variant: 'success' });
      setConfirmApprove(null);
      await refresh();
    } catch (err) {
      pushToast({
        title: 'Approval failed',
        message: err instanceof Error ? err.message : 'Could not approve.',
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!confirmReject) return;
    setBusy(true);
    try {
      await rejectCashRequirement(confirmReject.id);
      pushToast({ title: `${confirmReject.requirementNo} rejected`, variant: 'success' });
      setConfirmReject(null);
      await refresh();
    } catch (err) {
      pushToast({
        title: 'Rejection failed',
        message: err instanceof Error ? err.message : 'Could not reject.',
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConvert = async () => {
    if (!confirmConvert) return;
    setBusy(true);
    try {
      const result = await convertCashRequirement(confirmConvert.id);
      pushToast({
        title: 'Converted to voucher',
        message: `${confirmConvert.requirementNo} → ${result.voucherNo} (approved, ready to pay).`,
        variant: 'success',
      });
      setConfirmConvert(null);
      await refresh();
      navigate(`/cash-vouchers/${result.voucherId}`);
    } catch (err) {
      pushToast({
        title: 'Conversion failed',
        message: err instanceof Error ? err.message : 'Could not convert.',
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const canApprove = can('approve_voucher');

  const columns: DataTableColumn<CashRequirement>[] = [
    {
      key: 'no',
      header: 'Req #',
      sortValue: (r) => r.requirementNo,
      render: (r) => <span className="font-medium text-[#1E5AA8]">{r.requirementNo}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      sortValue: (r) => r.createdAt,
      render: (r) => <span className="tabular-nums whitespace-nowrap">{formatDate(r.createdAt)}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortValue: (r) => Number(r.amount),
      render: (r) => <MoneyCell amount={r.amount} className="font-semibold" />,
    },
    {
      key: 'purpose',
      header: 'Purpose',
      render: (r) => <span className="truncate max-w-[260px] inline-block">{r.purpose}</span>,
    },
    {
      key: 'project',
      header: 'Project / Site',
      render: (r) => (
        <span className="text-sm">
          {r.projectName ?? '—'}
          {r.siteName ? <span className="text-[#64748B]"> · {r.siteName}</span> : null}
        </span>
      ),
    },
    {
      key: 'requester',
      header: 'Requested by',
      render: (r) => (
        <div className="text-sm">
          <div>{r.requesterName ?? '—'}</div>
          {r.requesterPhone ? <div className="text-xs text-[#64748B]">{r.requesterPhone}</div> : null}
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (r) => (
        <span className="text-xs text-[#64748B]">
          {r.source === 'link' ? 'Request link' : r.source === 'whatsapp' ? 'WhatsApp' : 'Manual'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status,
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'voucher',
      header: 'Voucher',
      render: (r) =>
        r.voucherId ? (
          <Link
            to={`/cash-vouchers/${r.voucherId}`}
            onClick={(e) => e.stopPropagation()}
            className="text-xs font-medium text-[#1E5AA8] hover:underline"
          >
            {r.voucherNo}
          </Link>
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (r) => (
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setAttTarget(r)}
            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-[#1E5AA8] border border-[#BFDBFE] hover:bg-blue-50 rounded-[6px]"
          >
            <Paperclip className="w-3.5 h-3.5" />
            Files
          </button>
          {canApprove && r.status === 'pending' ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmApprove(r)}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-white bg-[#15803D] hover:bg-green-700 rounded-[6px]"
              >
                <Check className="w-3.5 h-3.5" />
                Approve
              </button>
              <button
                type="button"
                onClick={() => setConfirmReject(r)}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-[#B91C1C] border border-[#FECACA] hover:bg-red-50 rounded-[6px]"
              >
                <X className="w-3.5 h-3.5" />
                Reject
              </button>
            </>
          ) : null}
          {canApprove && r.status === 'approved' ? (
            <button
              type="button"
              onClick={() => setConfirmConvert(r)}
              className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-white bg-[#1E5AA8] hover:bg-blue-700 rounded-[6px]"
            >
              <Zap className="w-3.5 h-3.5" />
              Convert
            </button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Cash Requirements"
        subtitle="Cash requests sent through the company request link — approve here, then convert to a cash voucher"
      />

      <div className="mb-4 bg-[#EFF6FF] border border-[#BFDBFE] rounded-[6px] px-4 py-3 flex flex-wrap items-center gap-3">
        <Link2 className="w-5 h-5 text-[#1E5AA8] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-[#0F172A]">Staff request link</div>
          <div className="text-xs text-[#475569]">
            Pin this link in the company WhatsApp group — staff tap it and fill in
            the amount and purpose on their phone.
          </div>
        </div>
        {requestLink ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyLink}
              className="h-8 px-3 inline-flex items-center gap-1 text-xs font-medium text-[#1E5AA8] bg-white border border-[#BFDBFE] hover:bg-blue-50 rounded-[6px]"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a
              href={requestLink}
              target="_blank"
              rel="noreferrer"
              className="h-8 px-3 inline-flex items-center text-xs font-medium text-white bg-[#1E5AA8] hover:bg-blue-700 rounded-[6px]"
            >
              Open form
            </a>
          </div>
        ) : (
          <span className="text-xs text-[#64748B]">Loading…</span>
        )}
      </div>

      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setStatusFilter(f.value)}
            className={`h-8 px-3 text-xs font-medium rounded-[6px] border ${
              statusFilter === f.value
                ? 'bg-[#1E5AA8] text-white border-[#1E5AA8]'
                : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
        <div className="ml-auto">
          <YearFilter value={year} onChange={setYear} />
        </div>
      </div>

      <DataTable
        rows={items}
        columns={columns}
        getRowKey={(r) => r.id}
        loading={query.isLoading}
        error={query.error}
        onRetry={() => query.refetch()}
        emptyTitle="No cash requirements"
        emptyDescription="When staff submit a request through the link it will appear here for approval."
      />

      <ConfirmDialog
        open={confirmApprove !== null}
        title="Approve cash requirement?"
        description={
          confirmApprove
            ? `Approve ${confirmApprove.requirementNo} for TZS ${Number(confirmApprove.amount).toLocaleString()} — ${confirmApprove.purpose}?`
            : ''
        }
        confirmLabel="Approve"
        loading={busy}
        onConfirm={handleApprove}
        onCancel={() => setConfirmApprove(null)}
      />
      <ConfirmDialog
        open={confirmReject !== null}
        title="Reject cash requirement?"
        description={
          confirmReject
            ? `Reject ${confirmReject.requirementNo} for TZS ${Number(confirmReject.amount).toLocaleString()} — ${confirmReject.purpose}?`
            : ''
        }
        confirmLabel="Reject"
        loading={busy}
        onConfirm={handleReject}
        onCancel={() => setConfirmReject(null)}
      />
      <ConfirmDialog
        open={confirmConvert !== null}
        title="Convert to cash voucher?"
        description={
          confirmConvert
            ? `Create an approved cash voucher for ${confirmConvert.requirementNo} (TZS ${Number(confirmConvert.amount).toLocaleString()} — ${confirmConvert.purpose})? It will be ready to pay.`
            : ''
        }
        confirmLabel="Convert"
        loading={busy}
        onConfirm={handleConvert}
        onCancel={() => setConfirmConvert(null)}
      />

      {attTarget && (
        <EntityAttachmentsDialog
          open
          onClose={() => setAttTarget(null)}
          entityType="cash_requirement"
          entityId={attTarget.id}
          title={`Cash request ${attTarget.requirementNo}`}
        />
      )}
    </div>
  );
}
