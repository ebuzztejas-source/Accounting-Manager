import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { getLedgerStatement, listAccounts } from '../../api/accounting';
import { listContacts } from '../../api/contacts';
import { listProjects } from '../../api/projects';
import { useAuth } from '../../auth/AuthContext';
import { DatePicker } from '../../components/DatePicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { MoneyCell } from '../../components/MoneyCell';
import { PageHeader } from '../../components/PageHeader';
import { PrintLetterhead } from '../../components/PrintLetterhead';
import { TableSkeleton } from '../../components/Skeleton';
import { formatDate, TODAY_ISO, yearRange } from '../../lib/dates';
import { YearFilter } from '../../components/YearFilter';
import { formatTZS } from '../../lib/money';

export function LedgersPage() {
  const { companyId } = useAuth();
  const [entityType, setEntityType] = useState<'account' | 'client' | 'supplier' | 'project'>('account');
  const [entityId, setEntityId] = useState('');
  const [fromDate, setFromDate] = useState('2026-01-01');
  const [toDate, setToDate] = useState('2026-12-31');

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', companyId],
    queryFn: () => listAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });
  const { data: clientsData } = useQuery({
    queryKey: ['contacts-ledger', companyId, 'client'],
    queryFn: () => listContacts({ companyId: companyId || 'comp-mlima', type: 'client', limit: 100 }),
    enabled: !!companyId,
  });
  const { data: suppliersData } = useQuery({
    queryKey: ['contacts-ledger', companyId, 'supplier'],
    queryFn: () => listContacts({ companyId: companyId || 'comp-mlima', type: 'supplier', limit: 100 }),
    enabled: !!companyId,
  });
  const { data: projects = [] } = useQuery({
    queryKey: ['projects-ledger', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  const options =
    entityType === 'account'
      ? accounts.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))
      : entityType === 'client'
        ? (clientsData?.items ?? []).map((c) => ({ id: c.id, label: c.name }))
        : entityType === 'supplier'
          ? (suppliersData?.items ?? []).map((s) => ({ id: s.id, label: s.name }))
          : projects.map((p) => ({ id: p.id, label: `${p.code} — ${p.name}` }));

  useEffect(() => {
    if (options.length > 0 && !options.some((o) => o.id === entityId)) {
      setEntityId(options[0].id);
    }
  }, [options, entityId]);

  const { data: ledger, isLoading, error, refetch } = useQuery({
    queryKey: ['ledger', companyId, entityType, entityId, fromDate, toDate],
    queryFn: () =>
      getLedgerStatement({
        companyId: companyId || 'comp-mlima',
        entityType,
        entityId,
        fromDate,
        toDate,
      }),
    enabled: !!companyId && !!entityId,
  });

  return (
    <div className="print-container">
      <PrintLetterhead documentTitle="LEDGER STATEMENT" />
      <PageHeader
        title="Ledgers"
        subtitle="Inspect transaction history and running balances by Account, Client, Supplier, or Project"
        primaryAction={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            <Printer className="w-4 h-4" />
            Print Ledger
          </button>
        }
      />

      <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5 no-print">
        <div>
          <label htmlFor="led-type" className="block text-xs font-medium text-[#0F172A] mb-1">
            Ledger Type
          </label>
          <select
            id="led-type"
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value as typeof entityType);
              setEntityId('');
            }}
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          >
            <option value="account">Account</option>
            <option value="client">Client</option>
            <option value="supplier">Supplier</option>
            <option value="project">Project</option>
          </select>
        </div>

        <div>
          <label htmlFor="led-entity" className="block text-xs font-medium text-[#0F172A] mb-1">
            Select {entityType}
          </label>
          <select
            id="led-entity"
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
            className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <DatePicker id="led-from" label="From" value={fromDate} onChange={setFromDate} />
        <DatePicker id="led-to" label="To" value={toDate} onChange={setToDate} />
        <div>
          <span className="block text-xs font-medium text-[#0F172A] mb-1">Quick year</span>
          <YearFilter
            value={
              /^\d{4}-01-01$/.test(fromDate) &&
              fromDate.slice(0, 4) === toDate.slice(0, 4) &&
              toDate.endsWith('-12-31')
                ? Number(fromDate.slice(0, 4))
                : null
            }
            onChange={(y) => {
              if (y) {
                const r = yearRange(y);
                setFromDate(r.from);
                setToDate(r.to);
              } else {
                setFromDate('2000-01-01');
                setToDate(TODAY_ISO);
              }
            }}
          />
        </div>
      </div>

      {error ? (
        <ErrorBanner error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              Opening Balance:{' '}
              <strong className="tabular-nums text-[#0F172A]">{formatTZS(ledger?.openingBalance ?? '0.00')}</strong>
            </div>
            <div>
              Closing Balance:{' '}
              <strong className="tabular-nums text-[#1E5AA8]">{formatTZS(ledger?.closingBalance ?? '0.00')}</strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Date</th>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Source</th>
                  <th scope="col" className="px-3.5 py-2.5 text-left text-xs font-semibold text-[#64748B]">Description</th>
                  <th scope="col" className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Debit</th>
                  <th scope="col" className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Credit</th>
                  <th scope="col" className="px-3.5 py-2.5 text-right text-xs font-semibold text-[#64748B]">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(ledger?.rows ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#64748B]">
                      No transactions recorded for this ledger in the selected date range.
                    </td>
                  </tr>
                ) : (
                  (ledger?.rows ?? []).map((r) => (
                    <tr key={r.id} className="h-[40px] hover:bg-[#F1F5F9]">
                      <td className="px-3.5 py-2 tabular-nums whitespace-nowrap">{formatDate(r.date)}</td>
                      <td className="px-3.5 py-2 font-medium text-[#1E5AA8] whitespace-nowrap">
                        {r.sourceType} · {r.sourceNumber}
                      </td>
                      <td className="px-3.5 py-2">{r.description}</td>
                      <td className="px-3.5 py-2 text-right"><MoneyCell amount={r.debit} /></td>
                      <td className="px-3.5 py-2 text-right"><MoneyCell amount={r.credit} /></td>
                      <td className="px-3.5 py-2 text-right font-semibold"><MoneyCell amount={r.runningBalance} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
