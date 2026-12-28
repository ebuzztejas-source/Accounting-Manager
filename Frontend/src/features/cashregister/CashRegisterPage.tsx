import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  Download,
  Plus,
  ReceiptText,
  Save,
  Trash2,
} from 'lucide-react';
import {
  deleteRegisterDay,
  listRegisterDays,
  saveRegisterDay,
  type CashReceivedLine,
  type RegisterCf,
  type RegisterDayPayload,
  type RegisterRow,
} from '../../api/cashregister';
import { listBankAccounts, createBankTransfer } from '../../api/banking';
import { listAccounts } from '../../api/accounting';
import { saveExpense } from '../../api/expenses';
import { listProjectSites, listProjects } from '../../api/projects';
import type { Account } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { AccountPicker } from '../../components/AccountPicker';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { formatTZS } from '../../lib/money';

const blankRow = (): RegisterRow => ({ chk: false, date: '', site: '', by: '', time: '', det: '', amt: '' });
const blankCf = (): RegisterCf => ({ open: '', mode: 'all', bank: true });

const num = (v: string | undefined | null): number => {
  const n = parseFloat(String(v ?? '').replace(/[, ]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const fmt = (n: number): string =>
  n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const sumAmt = (rows: RegisterRow[]) => rows.reduce((s, r) => s + num(r.amt), 0);
const recvSum = (lines: CashReceivedLine[]) => lines.reduce((s, l) => s + num(l.a), 0);
const netWithdraw = (rows: RegisterRow[], received: CashReceivedLine[]) =>
  Math.max(0, sumAmt(rows) - recvSum(received));

interface DayCalc {
  n: number;
  withdrawn: number;
  cashIn: number;
  cashOut: number;
  closing: number;
  groups: Array<{ site: string; n: number; amt: number }>;
}

function calcDay(payload: RegisterDayPayload): DayCalc {
  const cf = payload.cf ?? blankCf();
  const counted = cf.mode === 'tick' ? payload.rows.filter((r) => r.chk) : payload.rows;
  const groupsMap = new Map<string, { site: string; n: number; amt: number }>();
  for (const r of counted) {
    const a = num(r.amt);
    const k = r.site.trim();
    if (!a && !k) continue;
    const g = k || '(No site)';
    const cur = groupsMap.get(g) ?? { site: g, n: 0, amt: 0 };
    cur.n += 1;
    cur.amt += a;
    groupsMap.set(g, cur);
  }
  const groups = [...groupsMap.values()].sort((a, b) => b.amt - a.amt);
  const cashOut = groups.reduce((s, g) => s + g.amt, 0);
  const withdrawn = netWithdraw(payload.rows, payload.received ?? []);
  const cashIn = (cf.bank ? withdrawn : 0) + recvSum(payload.received ?? []);
  const opening = num(cf.open);
  return {
    n: payload.rows.filter((r) => num(r.amt) || r.site.trim() || r.det.trim()).length,
    withdrawn,
    cashIn,
    cashOut,
    closing: opening + cashIn - cashOut,
    groups,
  };
}

function downloadCsv(filename: string, rows: Array<Array<string | number>>): void {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const inputCls =
  'w-full px-2 py-1.5 text-sm bg-transparent border-0 outline-none focus:bg-[#ECFDF5] focus:ring-1 focus:ring-[#0F766E] rounded-[4px]';
const thCls = 'px-2 py-2 text-left text-xs font-semibold text-white bg-[#0F766E] whitespace-nowrap';
const tdCls = 'px-2 py-0 border border-[#CBD5E1]';

export function CashRegisterPage() {
  const { companyId, can } = useAuth();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<'register' | 'cashflow' | 'days'>('register');
  const [workDate, setWorkDate] = useState(today);
  const [rows, setRows] = useState<RegisterRow[]>(() => Array.from({ length: 8 }, blankRow));
  const [received, setReceived] = useState<CashReceivedLine[]>([]);
  const [cf, setCf] = useState<RegisterCf>(blankCf());
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [convertOpen, setConvertOpen] = useState(false);
  const [expenseAcct, setExpenseAcct] = useState<Account | null>(null);
  const [error, setError] = useState<unknown>(null);

  const draftKey = `cashreg:${companyId}:${workDate}`;

  const daysQuery = useQuery({
    queryKey: ['cash-register-days', companyId],
    queryFn: () => listRegisterDays(),
    enabled: !!companyId,
  });
  const savedDays = daysQuery.data ?? [];
  const savedDay = useMemo(
    () => savedDays.find((d) => d.workDate === workDate) ?? null,
    [savedDays, workDate],
  );

  const banksQuery = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || ''),
    enabled: !!companyId,
  });
  const accountsQuery = useQuery({
    queryKey: ['accounts', companyId],
    queryFn: () => listAccounts(companyId || ''),
    enabled: !!companyId,
  });
  const banks = banksQuery.data ?? [];
  const projectsQuery = useQuery({
    queryKey: ['projects-picker', companyId],
    queryFn: () => listProjects(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });
  const projects = projectsQuery.data ?? [];
  const cashAccount = useMemo(() => {
    const accounts = accountsQuery.data ?? [];
    return (
      accounts.find((a) => a.subType === 'cash' && a.code === '1010') ??
      accounts.find((a) => a.subType === 'cash' && a.active) ??
      null
    );
  }, [accountsQuery.data]);

  // Load draft (localStorage) or saved day whenever the date/company changes.
  useEffect(() => {
    if (!companyId) return;
    const saved = savedDays.find((d) => d.workDate === workDate);
    const draftRaw = localStorage.getItem(`cashreg:${companyId}:${workDate}`);
    const draft = draftRaw ? (JSON.parse(draftRaw) as { rows?: RegisterRow[]; received?: CashReceivedLine[]; cf?: RegisterCf }) : null;
    const src = draft ?? (saved ? { rows: saved.payload.rows, received: saved.payload.received, cf: saved.payload.cf } : null);
    setRows(src?.rows?.length ? src.rows.map((r) => ({ ...blankRow(), ...r })) : Array.from({ length: 8 }, blankRow));
    setReceived(src?.received ?? []);
    setCf(src?.cf ?? blankCf());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, workDate, savedDays.length]);

  // Persist draft locally so a refresh never loses the day's work.
  useEffect(() => {
    if (!companyId) return;
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ rows, received, cf, savedAt: Date.now() }),
      );
    } catch {
      /* storage full — ignore */
    }
  }, [companyId, draftKey, rows, received, cf]);

  const payload: RegisterDayPayload = useMemo(
    () => ({ rows, received, cf, postedTransfer: savedDay?.payload.postedTransfer ?? null }),
    [rows, received, cf, savedDay],
  );
  const calc = useMemo(() => calcDay(payload), [payload]);
  const registerTotal = sumAmt(rows);
  const recv = recvSum(received);
  const net = netWithdraw(rows, received);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['cash-register-days', companyId] });

  const saveMutation = useMutation({
    mutationFn: () => saveRegisterDay(workDate, payload),
    onSuccess: () => {
      pushToast({ title: 'Day saved', message: `${workDate} — ${calc.n} entries`, variant: 'success' });
      void invalidate();
    },
    onError: (err) => setError(err),
  });

  const deleteMutation = useMutation({
    mutationFn: (d: string) => deleteRegisterDay(d),
    onSuccess: () => {
      pushToast({ title: 'Saved day deleted', variant: 'success' });
      void invalidate();
    },
    onError: (err) => setError(err),
  });

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!bankAccountId || !cashAccount) throw new Error('Pick a bank account first.');
      if (net <= 0) throw new Error('Nothing to withdraw — net amount is zero.');
      const bank = banks.find((b) => b.id === bankAccountId);
      const tr = await createBankTransfer(companyId || '', {
        fromAccountId: bankAccountId,
        fromAccountName: bank ? `${bank.bankName} — ${bank.name}` : bankAccountId,
        toAccountId: cashAccount.id,
        toAccountName: `${cashAccount.code} — ${cashAccount.name}`,
        amount: net.toFixed(2),
        date: workDate,
        reference: `CASH-WDR-${workDate}`,
        notes: `Cash withdrawal register ${workDate} — ${calc.n} site entries`,
      });
      await saveRegisterDay(workDate, { ...payload, postedTransfer: { id: tr.id, number: tr.number } });
      return tr;
    },
    onSuccess: (tr) => {
      pushToast({ title: 'Withdrawal posted', message: `${tr.number} — ${formatTZS(net.toFixed(2))} to cash`, variant: 'success' });
      void invalidate();
      void qc.invalidateQueries({ queryKey: ['bank-transfers'] });
    },
    onError: (err) => setError(err),
  });

  const updateRow = (i: number, patch: Partial<RegisterRow>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const pickProject = (i: number, projectId: string) => {
    const p = projects.find((item) => item.id === projectId) ?? null;
    updateRow(i, {
      projectId: p?.id,
      projectName: p?.name,
      siteId: undefined,
      siteName: undefined,
      site: p?.name ?? '',
    });
  };

  const convertibleRows = useMemo(
    () =>
      rows
        .map((r, i) => ({ r, i }))
        .filter((t) => num(t.r.amt) > 0 && !t.r.expenseId && !!t.r.projectId),
    [rows],
  );
  const convertibleTotal = convertibleRows.reduce((s, t) => s + num(t.r.amt), 0);
  const skippedRows = rows.filter((r) => num(r.amt) > 0 && !r.expenseId && !r.projectId).length;

  const convertMutation = useMutation({
    mutationFn: async () => {
      if (!expenseAcct || !cashAccount) {
        throw new Error('Pick an expense account first.');
      }
      if (convertibleRows.length === 0) {
        throw new Error('No rows to convert — each row needs an amount and a project.');
      }
      const created = new Map<number, string>();
      for (const { r, i } of convertibleRows) {
        const exp = await saveExpense(companyId || 'comp-mlima', {
          date: workDate,
          supplierName: r.by.trim() || r.siteName || r.projectName || 'Site cash advance',
          projectId: r.projectId,
          projectName: r.projectName,
          siteId: r.siteId,
          siteName: r.siteName,
          accountId: expenseAcct.id,
          accountName: expenseAcct.name,
          paidFromAccountId: cashAccount.id,
          description: r.det.trim() || `Cash withdrawal — ${r.site || r.projectName || 'site'}`,
          subtotal: num(r.amt).toFixed(2),
          vatAmount: '0.00',
          vatTreatment: 'exempt',
          total: num(r.amt).toFixed(2),
          notes: `Converted from cash withdrawal register ${workDate}`,
        });
        created.set(i, exp.id);
      }
      return created;
    },
    onSuccess: (created) => {
      setRows((rs) =>
        rs.map((r, i) => (created.has(i) ? { ...r, expenseId: created.get(i) } : r)),
      );
      setConvertOpen(false);
      setExpenseAcct(null);
      pushToast({
        title: 'Expenses created',
        message: `${created.size} draft expense${created.size === 1 ? '' : 's'} — review under Expenses`,
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['expenses'] });
    },
    onError: (err) => {
      setError(err);
      setConvertOpen(false);
    },
  });
  const updateReceived = (i: number, patch: Partial<CashReceivedLine>) =>
    setReceived((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const exportRegisterCsv = () => {
    const filled = rows.filter((r) => r.site.trim() || r.by.trim() || r.date.trim() || r.time.trim() || r.det.trim() || num(r.amt));
    if (!filled.length) return;
    downloadCsv(`Withdrawal_Register_${workDate}.csv`, [
      ['Withdrawal Register', workDate],
      [],
      ['No', 'Approval Date', 'Site Name', 'Approved By', 'Time', 'Details', 'Amount', 'Ticked'],
      ...filled.map((r, i) => [i + 1, r.date, r.site, r.by, r.time, r.det, num(r.amt), r.chk ? 'Yes' : '']),
      [],
      ['', '', '', '', '', 'TOTAL REQUIRED', registerTotal, ''],
      ['', '', '', '', '', 'CASH RECEIVED', recv, ''],
      ['', '', '', '', '', 'NET TO WITHDRAW', net, ''],
    ]);
  };

  const exportCashFlowCsv = () => {
    downloadCsv(`Daily_Cash_Flow_${workDate}.csv`, [
      ['Daily Cash Flow Report', workDate],
      [],
      ['Opening cash balance', num(cf.open)],
      [],
      ['CASH IN'],
      ...(cf.bank ? [['Cash withdrawn from bank (net of cash received)', net]] : []),
      ...received.filter((l) => l.d.trim() || num(l.a)).map((l) => [l.d.trim() || 'Cash received', num(l.a)]),
      ['Total cash in', calc.cashIn],
      [],
      [`CASH OUT (${cf.mode === 'tick' ? 'ticked entries only' : 'all entries'})`],
      ...calc.groups.map((g) => [`${g.site} (${g.n} ${g.n > 1 ? 'entries' : 'entry'})`, g.amt]),
      ['Total cash out', calc.cashOut],
      [],
      ['CLOSING CASH BALANCE', calc.closing],
    ]);
  };

  const visibleDays = useMemo(() => {
    return savedDays.filter(
      (d) => (!fromDate || d.workDate >= fromDate) && (!toDate || d.workDate <= toDate),
    );
  }, [savedDays, fromDate, toDate]);

  const openDay = (d: (typeof savedDays)[number]) => {
    if (rows.some((r) => r.site.trim() || num(r.amt)) && !window.confirm(`Open ${d.workDate}? The current register will be replaced.`)) return;
    setWorkDate(d.workDate);
    setRows(d.payload.rows?.length ? d.payload.rows.map((r) => ({ ...blankRow(), ...r })) : Array.from({ length: 8 }, blankRow));
    setReceived(d.payload.received ?? []);
    setCf(d.payload.cf ?? blankCf());
    setTab('register');
  };

  const daySummary = (d: (typeof savedDays)[number]) => calcDay(d.payload);

  return (
    <div>
      <PageHeader
        title="Cash Withdrawal Register"
        subtitle="Daily site cash withdrawals from the bank — register, cash flow and saved days"
      />

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      <div className="flex gap-2 mb-4 flex-wrap">
        {(
          [
            ['register', 'Register'],
            ['cashflow', 'Daily Cash Flow'],
            ['days', 'Saved Days'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`h-9 px-4 text-sm font-medium rounded-[6px] border ${
              tab === id
                ? 'bg-[#0F766E] text-white border-[#0F766E]'
                : 'bg-white text-[#0F172A] border-[#E2E8F0] hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'register' && (
        <div className="space-y-4">
          <div className="card-surface p-4 flex flex-wrap items-center gap-3">
            <label className="text-xs font-medium text-[#0F172A]">Register date</label>
            <input
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            />
            {savedDay ? (
              <span className="text-xs text-[#15803D] font-medium">
                Saved{savedDay.payload.postedTransfer ? ` · posted ${savedDay.payload.postedTransfer.number}` : ''}
              </span>
            ) : (
              <span className="text-xs text-[#64748B]">Not saved yet</span>
            )}
          </div>

          <div className="card-surface overflow-x-auto">
            <table className="w-full border-collapse" style={{ minWidth: 900 }}>
              <thead>
                <tr>
                  <th className={`${thCls} text-center w-10`}><span className="sr-only">Ticked</span></th>
                  <th className={`${thCls} w-10`}>No</th>
                  <th className={thCls}>Approval Date</th>
                  <th className={thCls}>Project / Site</th>
                  <th className={thCls}>Approved By</th>
                  <th className={thCls}>Time</th>
                  <th className={thCls}>Details</th>
                  <th className={`${thCls} text-right`}>Amount</th>
                  <th className={`${thCls} w-10`}><span className="sr-only">Delete</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={r.chk ? 'bg-[#F0FDF4]' : ''}>
                    <td className={`${tdCls} text-center`}>
                      <input
                        type="checkbox"
                        checked={r.chk}
                        onChange={(e) => updateRow(i, { chk: e.target.checked })}
                        className="w-4 h-4 accent-[#0F766E]"
                      />
                    </td>
                    <td className={`${tdCls} text-center text-xs text-[#64748B]`}>{i + 1}</td>
                    <td className={tdCls}><input className={inputCls} value={r.date} placeholder="dd/mm/yyyy" onChange={(e) => updateRow(i, { date: e.target.value })} /></td>
                    <td className={tdCls}>
                      <div className="flex flex-col gap-1 p-1 min-w-[190px]">
                        <select
                          className="w-full px-1 py-1 text-xs bg-transparent border-0 outline-none focus:bg-[#EFF6FF] rounded-[4px"
                          value={r.projectId ?? ''}
                          onChange={(e) => pickProject(i, e.target.value)}
                        >
                          <option value="">Project…</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        {r.projectId ? (
                          <RegisterRowSiteSelect
                            projectId={r.projectId}
                            value={r.siteId ?? ''}
                            onPick={(siteId, siteName) =>
                              updateRow(i, {
                                siteId: siteId || undefined,
                                siteName: siteName || undefined,
                                site: siteName || r.projectName || '',
                              })
                            }
                          />
                        ) : r.site ? (
                          <div className="px-1 text-[11px] text-[#64748B] truncate" title={r.site}>
                            {r.site}
                          </div>
                        ) : null}
                        {r.expenseId ? (
                          <div className="px-1 text-[10px] font-medium text-[#15803D]">→ expense draft</div>
                        ) : null}
                      </div>
                    </td>
                    <td className={tdCls}><input className={inputCls} value={r.by} placeholder="Approved by" onChange={(e) => updateRow(i, { by: e.target.value })} /></td>
                    <td className={tdCls}><input className={inputCls} value={r.time} placeholder="10:30 AM" onChange={(e) => updateRow(i, { time: e.target.value })} /></td>
                    <td className={tdCls}><input className={inputCls} value={r.det} placeholder="Details / purpose" onChange={(e) => updateRow(i, { det: e.target.value })} /></td>
                    <td className={tdCls}>
                      <input
                        className={`${inputCls} text-right tabular-nums`}
                        inputMode="decimal"
                        value={r.amt}
                        placeholder="0"
                        onChange={(e) => updateRow(i, { amt: e.target.value.replace(/[^0-9.,\s-]/g, '') })}
                      />
                    </td>
                    <td className={`${tdCls} text-center`}>
                      <button
                        type="button"
                        onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}
                        className="text-[#DC2626] hover:bg-red-50 rounded p-1"
                        title="Delete row"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={7} className="px-3 py-2.5 text-right text-sm font-bold text-[#0F172A] bg-[#FEF9C3] border border-[#CBD5E1]">
                    TOTAL REQUIRED
                  </td>
                  <td className="px-3 py-2.5 text-right text-base font-bold tabular-nums text-[#0F172A] bg-[#FEF9C3] border border-[#CBD5E1]">
                    {fmt(registerTotal)}
                  </td>
                  <td className="border-0 bg-transparent" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Cash received today */}
          <div className="card-surface p-4">
            <div className={`${thCls} inline-block rounded-t-[6px] px-3 py-2 mb-2`}>CASH RECEIVED TODAY (deducted from the withdrawal)</div>
            <div className="space-y-2">
              {received.map((l, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <input
                    className={`${inputCls} border border-[#E2E8F0] flex-1`}
                    value={l.d}
                    placeholder="Received from (e.g. site supervisor)"
                    onChange={(e) => updateReceived(i, { d: e.target.value })}
                  />
                  <input
                    className={`${inputCls} border border-[#E2E8F0] w-36 text-right tabular-nums`}
                    inputMode="decimal"
                    value={l.a}
                    placeholder="0"
                    onChange={(e) => updateReceived(i, { a: e.target.value.replace(/[^0-9.,\s-]/g, '') })}
                  />
                  <button type="button" onClick={() => setReceived((ls) => ls.filter((_, idx) => idx !== i))} className="text-[#DC2626] hover:bg-red-50 rounded p-1.5">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setReceived((ls) => [...ls, { d: '', a: '' }])}
                className="h-8 px-3 text-xs font-medium text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] rounded-[6px] hover:bg-[#CCFBF1]"
              >
                + Add cash received
              </button>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-3 max-w-xl">
              <div className="bg-slate-50 border border-[#E2E8F0] rounded-[6px] p-3">
                <div className="text-[11px] text-[#64748B]">Total required</div>
                <div className="text-sm font-bold tabular-nums">{fmt(registerTotal)}</div>
              </div>
              <div className="bg-slate-50 border border-[#E2E8F0] rounded-[6px] p-3">
                <div className="text-[11px] text-[#64748B]">Less: cash received</div>
                <div className="text-sm font-bold tabular-nums">{fmt(recv)}</div>
              </div>
              <div className="bg-[#FEF9C3] border border-[#FDE68A] rounded-[6px] p-3">
                <div className="text-[11px] font-semibold text-[#854D0E]">NET TO WITHDRAW FROM BANK</div>
                <div className="text-base font-bold tabular-nums text-[#0F172A]">{fmt(net)}</div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {can('create_document') ? (
              <button
                type="button"
                disabled={saveMutation.isPending || calc.n === 0}
                onClick={() => saveMutation.mutate()}
                className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
              >
                <Save className="w-4 h-4" /> Save day
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setRows((rs) => [...rs, blankRow()])}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Plus className="w-4 h-4" /> Add row
            </button>
            {can('create_document') ? (
              <button
                type="button"
                disabled={convertibleRows.length === 0}
                onClick={() => setConvertOpen(true)}
                title={
                  convertibleRows.length === 0
                    ? 'Rows need an amount and a project before they can become expenses'
                    : undefined
                }
                className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] hover:bg-[#CCFBF1] rounded-[6px] disabled:opacity-50"
              >
                <ReceiptText className="w-4 h-4" /> Convert to expenses
                {convertibleRows.length > 0 ? ` (${convertibleRows.length})` : ''}
              </button>
            ) : null}
            <button
              type="button"
              onClick={exportRegisterCsv}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Download className="w-4 h-4" /> Excel (CSV)
            </button>
          </div>
          <p className="text-[11px] text-[#64748B]">
            Tick rows you actually paid out — the Cash Flow tab can count only ticked entries.
            Saving stores this day on the server so it survives device changes.
          </p>
        </div>
      )}

      {convertOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
            <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Convert register rows to expenses</h3>
            <p className="text-xs text-[#64748B] mb-3">
              Creates a <strong>draft expense</strong> for each row that has an amount and a project —
              paid from <strong>{cashAccount ? `${cashAccount.code} ${cashAccount.name}` : 'Cash on Hand'}</strong>,
              dated {workDate}. Total:{' '}
              <strong className="tabular-nums">{fmt(convertibleTotal)}</strong> across{' '}
              {convertibleRows.length} row{convertibleRows.length === 1 ? '' : 's'}.
              {skippedRows > 0 ? ` ${skippedRows} row${skippedRows === 1 ? '' : 's'} skipped (no project).` : ''}
            </p>
            <AccountPicker
              id="convert-expense-account"
              label="Expense account"
              value={expenseAcct?.id ?? ''}
              onChange={setExpenseAcct}
              filterTypes={['expense']}
            />
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setConvertOpen(false)}
                className="px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={convertMutation.isPending || !expenseAcct}
                onClick={() => convertMutation.mutate()}
                className="px-3.5 py-1.5 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-[6px] disabled:opacity-60"
              >
                {convertMutation.isPending ? 'Converting…' : 'Create expenses'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'cashflow' && (
        <div className="space-y-4">
          <div className="card-surface p-4 flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-[#0F172A]">Date:</span>
            <span className="text-sm font-semibold">{workDate}</span>
            <span className="text-xs text-[#64748B]">(change it on the Register tab)</span>
          </div>

          <div className="card-surface p-5 max-w-2xl">
            <table className="w-full border-collapse">
              <tbody>
                <tr>
                  <td className="py-2.5 pr-3 text-sm text-[#0F172A]">Opening cash balance</td>
                  <td className="py-2.5 w-44">
                    <input
                      className="w-full h-9 px-2.5 text-sm text-right tabular-nums bg-white border border-[#E2E8F0] rounded-[6px]"
                      inputMode="decimal"
                      value={cf.open}
                      onChange={(e) => setCf((c) => ({ ...c, open: e.target.value.replace(/[^0-9.,\s-]/g, '') }))}
                      placeholder="0"
                    />
                  </td>
                  <td />
                </tr>
                <tr><td colSpan={3} className={`${thCls} rounded-t-[6px]`}>CASH IN</td></tr>
                <tr>
                  <td className="py-2.5 pr-3 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={cf.bank}
                        onChange={(e) => setCf((c) => ({ ...c, bank: e.target.checked }))}
                        className="w-4 h-4 accent-[#0F766E]"
                      />
                      Cash withdrawn from bank (net of cash received)
                    </label>
                  </td>
                  <td className="py-2.5 text-right text-sm font-semibold tabular-nums">{fmt(net)}</td>
                  <td />
                </tr>
                {received.filter((l) => l.d.trim() || num(l.a)).map((l, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-3 text-sm pl-7 text-[#475569]">{l.d.trim() || 'Cash received'}</td>
                    <td className="py-1.5 text-right text-sm tabular-nums">{fmt(num(l.a))}</td>
                    <td />
                  </tr>
                ))}
                <tr>
                  <td className="py-2.5 pr-3 text-sm font-bold bg-slate-50 border-t border-[#E2E8F0]">Total cash in</td>
                  <td className="py-2.5 text-right text-sm font-bold tabular-nums bg-slate-50 border-t border-[#E2E8F0]">{fmt(calc.cashIn)}</td>
                  <td className="bg-slate-50 border-t border-[#E2E8F0]" />
                </tr>
                <tr>
                  <td colSpan={3} className={`${thCls} mt-2`}>
                    <span className="inline-flex items-center gap-2">
                      CASH OUT (from Register, by site)
                      <select
                        value={cf.mode}
                        onChange={(e) => setCf((c) => ({ ...c, mode: e.target.value as 'all' | 'tick' }))}
                        className="h-7 px-2 text-xs text-[#0F172A] rounded-[4px] border-0"
                      >
                        <option value="all">All entries</option>
                        <option value="tick">Only ticked entries</option>
                      </select>
                    </span>
                  </td>
                </tr>
                {calc.groups.length === 0 ? (
                  <tr><td colSpan={3} className="py-3 text-sm text-[#64748B]">No entries counted from the Register</td></tr>
                ) : (
                  calc.groups.map((g) => (
                    <tr key={g.site}>
                      <td className="py-1.5 pr-3 text-sm pl-7 text-[#475569]">
                        {g.site} <span className="text-[#94A3B8]">({g.n} {g.n > 1 ? 'entries' : 'entry'})</span>
                      </td>
                      <td className="py-1.5 text-right text-sm tabular-nums">{fmt(g.amt)}</td>
                      <td />
                    </tr>
                  ))
                )}
                <tr>
                  <td className="py-2.5 pr-3 text-sm font-bold bg-slate-50 border-t border-[#E2E8F0]">Total cash out</td>
                  <td className="py-2.5 text-right text-sm font-bold tabular-nums bg-slate-50 border-t border-[#E2E8F0]">{fmt(calc.cashOut)}</td>
                  <td className="bg-slate-50 border-t border-[#E2E8F0]" />
                </tr>
                <tr>
                  <td className="py-3 pr-3 text-base font-bold bg-[#FEF9C3] border border-[#CBD5E1]">CLOSING CASH BALANCE</td>
                  <td className="py-3 text-right text-lg font-bold tabular-nums bg-[#FEF9C3] border border-[#CBD5E1]">{fmt(calc.closing)}</td>
                  <td className="bg-[#FEF9C3] border border-[#CBD5E1]" />
                </tr>
              </tbody>
            </table>
          </div>

          {/* Post withdrawal to ledger */}
          <div className="card-surface p-4 max-w-2xl">
            <h3 className="text-sm font-semibold text-[#0F172A] mb-2">Post bank withdrawal to ledger</h3>
            <p className="text-xs text-[#64748B] mb-3">
              Creates a real bank transfer from the selected bank account to your cash ledger account
              (Dr Cash on Hand / Cr Bank) for <strong>{formatTZS(net.toFixed(2))}</strong> dated {workDate}.
              {savedDay?.payload.postedTransfer ? ` Already posted as ${savedDay.payload.postedTransfer.number}.` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
                className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px] min-w-[220px]"
              >
                <option value="">Select bank account…</option>
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>{b.bankName} — {b.name}</option>
                ))}
              </select>
              {can('post_document') && !savedDay?.payload.postedTransfer ? (
                <button
                  type="button"
                  disabled={transferMutation.isPending || !bankAccountId || net <= 0}
                  title={
                    net <= 0
                      ? 'Nothing to withdraw — register total minus cash received is zero or less. Enter amounts in the Register tab.'
                      : !bankAccountId
                        ? 'Select a bank account first'
                        : undefined
                  }
                  onClick={() => transferMutation.mutate()}
                  className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-[6px] disabled:opacity-50"
                >
                  <ArrowDownToLine className="w-4 h-4" />
                  {transferMutation.isPending ? 'Posting…' : 'Post withdrawal'}
                </button>
              ) : null}
            </div>
            {net <= 0 && !savedDay?.payload.postedTransfer ? (
              <p className="text-[11px] text-[#B45309] mt-2">
                Net withdrawal is zero — the Register total ({fmt(registerTotal)}) minus cash received ({fmt(recv)})
                is not positive. Enter site amounts on the Register tab first.
              </p>
            ) : null}
            {!cashAccount ? (
              <p className="text-[11px] text-[#B45309] mt-2">No cash ledger account (subtype “cash”) found — posting unavailable.</p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportCashFlowCsv}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
            >
              <Download className="w-4 h-4" /> Cash flow (CSV)
            </button>
            {can('create_document') ? (
              <button
                type="button"
                disabled={saveMutation.isPending || calc.n === 0}
                onClick={() => saveMutation.mutate()}
                className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
              >
                <Save className="w-4 h-4" /> Save day
              </button>
            ) : null}
          </div>
        </div>
      )}

      {tab === 'days' && (
        <div className="space-y-4">
          <div className="card-surface p-4 flex flex-wrap items-center gap-3">
            <label className="text-xs font-medium text-[#0F172A]">From</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]" />
            <label className="text-xs font-medium text-[#0F172A]">To</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]" />
            {visibleDays.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const s = visibleDays.map(daySummary);
                  downloadCsv(`Cash_Register_Report_${fromDate || 'start'}_to_${toDate || 'end'}.csv`, [
                    ['Date', 'Entries', 'Withdrawn from bank (net)', 'Cash in', 'Cash out', 'Closing balance'],
                    ...visibleDays.map((d, i) => [d.workDate, s[i]!.n, s[i]!.withdrawn, s[i]!.cashIn, s[i]!.cashOut, s[i]!.closing]),
                    ['TOTAL', s.reduce((a, x) => a + x.n, 0), s.reduce((a, x) => a + x.withdrawn, 0), s.reduce((a, x) => a + x.cashIn, 0), s.reduce((a, x) => a + x.cashOut, 0), s[s.length - 1]!.closing],
                  ]);
                }}
                className="h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
              >
                <Download className="w-4 h-4" /> Period report (CSV)
              </button>
            ) : null}
          </div>

          <div className="card-surface overflow-hidden">
            {daysQuery.isLoading ? (
              <div className="p-4 space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
            ) : visibleDays.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#64748B]">
                No saved days yet. Fill the Register tab and press <strong>Save day</strong>.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      <th className={thCls}>Date</th>
                      <th className={`${thCls} text-right`}>Entries</th>
                      <th className={`${thCls} text-right`}>Withdrawn</th>
                      <th className={`${thCls} text-right`}>Cash in</th>
                      <th className={`${thCls} text-right`}>Cash out</th>
                      <th className={`${thCls} text-right`}>Closing</th>
                      <th className={`${thCls} text-right`}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {visibleDays.map((d) => {
                      const s = daySummary(d);
                      return (
                        <tr key={d.workDate} className="hover:bg-[#F1F5F9]">
                          <td className="px-3.5 py-2 font-medium text-[#0F172A] whitespace-nowrap">{d.workDate}</td>
                          <td className="px-3.5 py-2 text-right tabular-nums">{s.n}</td>
                          <td className="px-3.5 py-2 text-right tabular-nums">{fmt(s.withdrawn)}</td>
                          <td className="px-3.5 py-2 text-right tabular-nums">{fmt(s.cashIn)}</td>
                          <td className="px-3.5 py-2 text-right tabular-nums">{fmt(s.cashOut)}</td>
                          <td className="px-3.5 py-2 text-right tabular-nums font-semibold">{fmt(s.closing)}</td>
                          <td className="px-3.5 py-2 text-right whitespace-nowrap">
                            <button type="button" onClick={() => openDay(d)} className="h-7 px-2 text-xs font-medium text-[#1E5AA8] hover:bg-[#EFF6FF] rounded-[4px]">Open</button>
                            {can('edit_document') ? (
                              <button type="button" onClick={() => { if (window.confirm(`Delete saved day ${d.workDate}?`)) deleteMutation.mutate(d.workDate); }} className="h-7 px-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 rounded-[4px]">Delete</button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-[11px] text-[#64748B]">
            Saved days live on the server per company. Closing balance of one day is informational —
            carry it into the next day's <strong>Opening cash balance</strong> on the Cash Flow tab.
          </p>
        </div>
      )}
    </div>
  );
}

/** Site dropdown for one register row — options come from the row's project. */
function RegisterRowSiteSelect({
  projectId,
  value,
  onPick,
}: {
  projectId: string;
  value: string;
  onPick: (siteId: string, siteName: string) => void;
}) {
  const sitesQuery = useQuery({
    queryKey: ['register-row-sites', projectId],
    queryFn: () => listProjectSites(projectId),
    enabled: !!projectId,
  });
  const sites = sitesQuery.data ?? [];
  return (
    <select
      className="w-full px-1 py-1 text-xs bg-transparent border-0 outline-none focus:bg-[#ECFDF5] rounded-[4px] text-[#475569]"
      value={value}
      onChange={(e) => {
        const s = sites.find((item) => item.id === e.target.value) ?? null;
        onPick(s?.id ?? '', s?.name ?? '');
      }}
    >
      <option value="">{sites.length === 0 ? 'All / General site' : 'Site…'}</option>
      {sites.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}
