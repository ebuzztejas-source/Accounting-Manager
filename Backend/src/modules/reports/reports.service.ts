import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query } from '../../db.js';
import { reportsCache } from '../../lib/posting.js';
import { optionalUuid, parseDate } from '../sales/common.js';

const d = (value: unknown) => new Decimal(String(value ?? 0));
const money2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

interface CachedReport<T> {
  data: T;
  cacheHit: boolean;
}

async function cachedReport<T>(
  companyId: string,
  name: string,
  filters: Record<string, unknown>,
  compute: () => Promise<T>,
): Promise<CachedReport<T>> {
  const key = `${name}:${JSON.stringify(filters)}`;
  const hit = reportsCache.get(companyId, key) as T | undefined;
  if (hit !== undefined) return { data: hit, cacheHit: true };
  const data = await compute();
  reportsCache.set(companyId, key, data);
  return { data, cacheHit: false };
}

/** Runs async tasks with at most `limit` in flight (separate pooled connections). */
async function parallel(tasks: Array<() => Promise<unknown>>, limit = 4): Promise<unknown[]> {
  const results = new Array<unknown>(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      results[index] = await tasks[index]!();
    }
  });
  await Promise.all(workers);
  return results;
}

async function validateProjectSite(
  companyId: string,
  projectId: string | null,
  siteId: string | null,
): Promise<void> {
  if (projectId) {
    const project = await query<{ id: string }>(
      `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
      [projectId, companyId],
    );
    if (!project.rows[0]) {
      throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
    }
  }
  if (siteId) {
    const site = await query<{ id: string }>(
      `SELECT id FROM sites WHERE id = $1 AND company_id = $2`,
      [siteId, companyId],
    );
    if (!site.rows[0]) {
      throw new AppError('NOT_FOUND', 'The site was not found.', { layer: 'repository/SQL' });
    }
  }
}

// ---------------- Profit & Loss ----------------

interface PlRow {
  code: string;
  name: string;
  type: string;
  subtype: string | null;
  debit: string;
  credit: string;
}

async function periodActivity(
  companyId: string,
  from: string,
  to: string,
  projectId: string | null,
  siteId: string | null,
): Promise<PlRow[]> {
  const result = await query<PlRow>(
    `SELECT pa.code, pa.name, pa.type, a.subtype, pa.debit::text, pa.credit::text
       FROM fn_period_activity($1, $2::date, $3::date, $4::uuid, $5::uuid) pa
       JOIN accounts a ON a.id = pa.account_id`,
    [companyId, from, to, projectId, siteId],
  );
  return result.rows;
}

function buildPlSection(rows: PlRow[]) {
  const income = new Map<string, { code: string; name: string; amount: Decimal }>();
  const cost = new Map<string, { code: string; name: string; amount: Decimal }>();
  const expenses = new Map<string, { code: string; name: string; amount: Decimal }>();
  const bump = (
    map: Map<string, { code: string; name: string; amount: Decimal }>,
    row: PlRow,
    amount: Decimal,
  ) => {
    const key = row.code;
    const entry = map.get(key) ?? { code: row.code, name: row.name, amount: new Decimal(0) };
    entry.amount = entry.amount.plus(amount);
    map.set(key, entry);
  };
  for (const row of rows) {
    if (row.type === 'income') {
      bump(income, row, d(row.credit).minus(row.debit));
    } else if (row.type === 'expense') {
      const amount = d(row.debit).minus(row.credit);
      if (row.subtype === 'cost') bump(cost, row, amount);
      else bump(expenses, row, amount);
    }
  }
  const sortByCode = (map: Map<string, { code: string; name: string; amount: Decimal }>) =>
    [...map.values()]
      .map((entry) => ({ ...entry, amount: money2(entry.amount) }))
      .sort((a, b) => a.code.localeCompare(b.code));
  const incomeList = sortByCode(income);
  const costList = sortByCode(cost);
  const expenseList = sortByCode(expenses);
  const totalIncome = incomeList.reduce((acc, r) => acc.plus(r.amount), new Decimal(0));
  const totalCost = costList.reduce((acc, r) => acc.plus(r.amount), new Decimal(0));
  const totalExpenses = expenseList.reduce((acc, r) => acc.plus(r.amount), new Decimal(0));
  const grossProfit = totalIncome.minus(totalCost);
  const netProfit = grossProfit.minus(totalExpenses);
  return {
    income: incomeList,
    totalIncome: money2(totalIncome),
    costOfSales: costList,
    totalCost: money2(totalCost),
    grossProfit: money2(grossProfit),
    expenses: expenseList,
    totalExpenses: money2(totalExpenses),
    netProfit: money2(netProfit),
  };
}

function previousPeriod(from: string, to: string): { from: string; to: string } {
  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T00:00:00Z`);
  const days = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  const prevTo = new Date(fromDate.getTime() - 86_400_000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86_400_000);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { from: iso(prevFrom), to: iso(prevTo) };
}

export async function profitLoss(
  companyId: string,
  input: Record<string, unknown>,
): Promise<CachedReport<Record<string, unknown>>> {
  const from = parseDate(input.from, 'from');
  const to = parseDate(input.to, 'to');
  if (from > to) {
    throw new AppError('VALIDATION_ERROR', 'from must be on or before to.', {
      layer: 'route/validation',
    });
  }
  const projectId = optionalUuid(input.projectId ?? input.project_id, 'projectId');
  const siteId = optionalUuid(input.siteId ?? input.site_id, 'siteId');
  const compare = input.compare === undefined || input.compare === '' ? null : input.compare;
  if (compare !== null && compare !== 'previous') {
    throw new AppError('VALIDATION_ERROR', 'compare must be "previous".', {
      layer: 'route/validation',
    });
  }
  const filters = { from, to, projectId, siteId, compare };
  return cachedReport(companyId, 'profit-loss', filters, async () => {
    await validateProjectSite(companyId, projectId, siteId);
    const current = buildPlSection(await periodActivity(companyId, from, to, projectId, siteId));
    const data: Record<string, unknown> = {
      from,
      to,
      projectId,
      siteId,
      compare,
      ...current,
    };
    if (compare === 'previous') {
      const prev = previousPeriod(from, to);
      const prevRows = await periodActivity(companyId, prev.from, prev.to, projectId, siteId);
      data.previous = { from: prev.from, to: prev.to, ...buildPlSection(prevRows) };
    }
    return data;
  });
}

// ---------------- Balance sheet ----------------

export async function balanceSheet(
  companyId: string,
  input: Record<string, unknown>,
): Promise<CachedReport<Record<string, unknown>>> {
  const asOf = parseDate(input.asOf ?? input.as_of, 'asOf');
  return cachedReport(companyId, 'balance-sheet', { asOf }, async () => {
    const result = await query<{
      accountId: string;
      code: string;
      name: string;
      type: string;
      debit: string;
      credit: string;
    }>(`SELECT * FROM fn_trial_balance($1, $2::date, NULL::uuid)`, [companyId, asOf]);

    const sections: Record<'assets' | 'liabilities' | 'equityAccounts', Array<{ code: string; name: string; amount: string }>> = {
      assets: [],
      liabilities: [],
      equityAccounts: [],
    };
    let earnings = new Decimal(0);
    const push = (
      list: Array<{ code: string; name: string; amount: string }>,
      row: { code: string; name: string },
      amount: Decimal,
    ) => {
      if (!amount.isZero()) list.push({ code: row.code, name: row.name, amount: money2(amount) });
    };
    for (const row of result.rows) {
      const debit = d(row.debit);
      const credit = d(row.credit);
      if (row.type === 'asset') {
        push(sections.assets, row, debit.minus(credit));
      } else if (row.type === 'liability') {
        push(sections.liabilities, row, credit.minus(debit));
      } else if (row.type === 'equity') {
        push(sections.equityAccounts, row, credit.minus(debit));
      } else if (row.type === 'income') {
        earnings = earnings.plus(credit.minus(debit));
      } else if (row.type === 'expense') {
        earnings = earnings.minus(debit.minus(credit));
      }
    }
    sections.equityAccounts.push({
      code: 'EARNINGS',
      name: 'Current and prior earnings',
      amount: money2(earnings),
    });
    const total = (list: Array<{ amount: string }>) =>
      list.reduce((acc, row) => acc.plus(row.amount), new Decimal(0));
    const totalAssets = total(sections.assets);
    const totalLiabilities = total(sections.liabilities);
    const totalEquity = total(sections.equityAccounts);
    return {
      asOf,
      assets: sections.assets,
      totalAssets: money2(totalAssets),
      liabilities: sections.liabilities,
      totalLiabilities: money2(totalLiabilities),
      equity: sections.equityAccounts,
      totalEquity: money2(totalEquity),
      isBalanced: totalAssets.equals(totalLiabilities.plus(totalEquity)),
    };
  });
}

// ---------------- VAT ----------------

interface VatRow {
  month: string;
  kind: string;
  net: string;
  vat: string;
  docs: number;
}

export async function vatReport(
  companyId: string,
  input: Record<string, unknown>,
): Promise<CachedReport<Record<string, unknown>>> {
  const from = parseDate(input.from, 'from');
  const to = parseDate(input.to, 'to');
  if (from > to) {
    throw new AppError('VALIDATION_ERROR', 'from must be on or before to.', {
      layer: 'route/validation',
    });
  }
  const filters = { from, to };
  return cachedReport(companyId, 'vat', filters, async () => {
    const result = await query<VatRow>(
      `SELECT * FROM (
         SELECT date_trunc('month', i.issue_date)::date::text AS month, 'output' AS kind,
                COALESCE(SUM(i.subtotal),0)::text AS net,
                COALESCE(SUM(i.tax_total),0)::text AS vat,
                COUNT(*)::int AS docs
           FROM invoices i
          WHERE i.company_id = $1 AND i.status IN ('posted','partially_paid','paid')
            AND i.issue_date BETWEEN $2::date AND $3::date
          GROUP BY 1
         UNION ALL
         SELECT date_trunc('month', b.bill_date)::date::text, 'input',
                COALESCE(SUM(b.subtotal),0)::text,
                COALESCE(SUM(b.tax_total),0)::text,
                COUNT(*)::int
           FROM bills b
          WHERE b.company_id = $1 AND b.status IN ('posted','partially_paid','paid')
            AND b.bill_date BETWEEN $2::date AND $3::date
          GROUP BY 1
         UNION ALL
         SELECT date_trunc('month', x.expense_date)::date::text, 'input',
                COALESCE(SUM(x.amount),0)::text,
                COALESCE(SUM(x.tax_amount),0)::text,
                COUNT(*)::int
           FROM expenses x
          WHERE x.company_id = $1 AND x.status = 'posted' AND x.tax_amount > 0
            AND x.vat_treatment <> 'non_creditable'
            AND x.expense_date BETWEEN $2::date AND $3::date
          GROUP BY 1
       ) t ORDER BY month, kind`,
      [companyId, from, to],
    );
    const months = new Map<string, Record<string, unknown>>();
    for (const row of result.rows) {
      const month = String(row.month).slice(0, 10);
      const entry =
        (months.get(month) as Record<string, unknown> | undefined) ??
        ({ month, outputVat: '0.00', inputVat: '0.00', net: '0.00', documents: 0 } as Record<
          string,
          unknown
        >);
      if (row.kind === 'output') {
        entry.outputVat = money2(d(entry.outputVat).plus(row.vat));
        entry.outputNet = money2(d(entry.outputNet ?? 0).plus(row.net));
        entry.outputDocs = d(entry.outputDocs ?? 0).plus(row.docs).toNumber();
      } else {
        entry.inputVat = money2(d(entry.inputVat).plus(row.vat));
        entry.inputNet = money2(d(entry.inputNet ?? 0).plus(row.net));
        entry.inputDocs = d(entry.inputDocs ?? 0).plus(row.docs).toNumber();
      }
      months.set(month, entry);
    }
    const list = [...months.values()].map((entry) => {
      const output = d(entry.outputVat as string);
      const input = d(entry.inputVat as string);
      const net = output.minus(input);
      return {
        ...entry,
        payable: money2(net.gt(0) ? net : new Decimal(0)),
        refundable: money2(net.lt(0) ? net.neg() : new Decimal(0)),
      };
    });
    return { from, to, months: list };
  });
}

// ---------------- Ageing ----------------

const BUCKETS = ['current', 'days1to30', 'days31to60', 'days61to90', 'days90plus'] as const;
type Bucket = (typeof BUCKETS)[number];

function bucketFor(days: number | null): Bucket {
  if (days === null || days <= 0) return 'current';
  if (days <= 30) return 'days1to30';
  if (days <= 60) return 'days31to60';
  if (days <= 90) return 'days61to90';
  return 'days90plus';
}

interface AgeingDoc {
  documentId: string;
  number: string;
  dueDate: string | null;
  balance: string;
  days: number | null;
  bucket: Bucket;
}

interface AgeingParty {
  contactId: string;
  name: string;
  documents: AgeingDoc[];
  totals: Record<Bucket, string>;
  total: string;
}

async function ageingReport(
  companyId: string,
  asOf: string,
  kind: 'receivables' | 'payables',
): Promise<Record<string, unknown>> {
  const view = kind === 'receivables' ? 'v_receivables' : 'v_payables';
  const idCol = kind === 'receivables' ? 'invoice_id' : 'bill_id';
  const result = await query<{
    contactId: string;
    name: string;
    documentId: string;
    number: string;
    dueDate: string | null;
    balance: string;
    days: number | null;
  }>(
    `SELECT v.contact_id AS "contactId", COALESCE(c.name, 'Unknown') AS name,
            v.${idCol} AS "documentId", v.number, v.due_date::text AS "dueDate",
            v.balance::text AS balance,
            CASE WHEN v.due_date IS NULL THEN NULL ELSE ($2::date - v.due_date) END AS days
       FROM ${view} v
       LEFT JOIN contacts c ON c.id = v.contact_id
      WHERE v.company_id = $1
      ORDER BY v.due_date NULLS LAST, v.number`,
    [companyId, asOf],
  );
  const totals: Record<Bucket, Decimal> = {
    current: new Decimal(0),
    days1to30: new Decimal(0),
    days31to60: new Decimal(0),
    days61to90: new Decimal(0),
    days90plus: new Decimal(0),
  };
  const parties = new Map<string, AgeingParty>();
  for (const row of result.rows) {
    const balance = d(row.balance);
    if (balance.lte(0)) continue;
    const bucket = bucketFor(row.days);
    totals[bucket] = totals[bucket].plus(balance);
    let party = parties.get(row.contactId);
    if (!party) {
      party = {
        contactId: row.contactId,
        name: row.name,
        documents: [],
        totals: {
          current: '0.00',
          days1to30: '0.00',
          days31to60: '0.00',
          days61to90: '0.00',
          days90plus: '0.00',
        },
        total: '0.00',
      };
      parties.set(row.contactId, party);
    }
    party.documents.push({
      documentId: row.documentId,
      number: row.number,
      dueDate: row.dueDate,
      balance: money2(balance),
      days: row.days,
      bucket,
    });
    party.totals[bucket] = money2(d(party.totals[bucket]).plus(balance));
    party.total = money2(d(party.total).plus(balance));
  }
  const grand = BUCKETS.reduce((acc, key) => acc.plus(totals[key]), new Decimal(0));
  return {
    asOf,
    kind,
    totals: {
      current: money2(totals.current),
      days1to30: money2(totals.days1to30),
      days31to60: money2(totals.days31to60),
      days61to90: money2(totals.days61to90),
      days90plus: money2(totals.days90plus),
      total: money2(grand),
    },
    parties: [...parties.values()].sort((a, b) => d(b.total).cmp(d(a.total))),
  };
}

export function ageingReceivables(companyId: string, input: Record<string, unknown>) {
  const asOf = parseDate(input.asOf ?? input.as_of, 'asOf');
  return cachedReport(companyId, 'ageing-receivables', { asOf }, () =>
    ageingReport(companyId, asOf, 'receivables'),
  );
}

export function ageingPayables(companyId: string, input: Record<string, unknown>) {
  const asOf = parseDate(input.asOf ?? input.as_of, 'asOf');
  return cachedReport(companyId, 'ageing-payables', { asOf }, () =>
    ageingReport(companyId, asOf, 'payables'),
  );
}

// ---------------- Balances owed ----------------

export async function balancesOwed(
  companyId: string,
  input: Record<string, unknown>,
): Promise<CachedReport<Record<string, unknown>>> {
  const asOf = parseDate(input.asOf ?? input.as_of, 'asOf');
  return cachedReport(companyId, 'balances-owed', { asOf }, async () => {
    interface OwedRow {
      kind: 'receivable' | 'payable';
      contactId: string;
      name: string;
      total: string;
      overdue: string;
      documents: number;
    }
    const result = await query<OwedRow>(
      `SELECT kind, "contactId", name, total::text, overdue::text, documents
         FROM (
           SELECT 'receivable' AS kind, v.contact_id AS "contactId",
                  COALESCE(c.name, 'Unknown') AS name,
                  SUM(v.balance) AS total,
                  COALESCE(SUM(v.balance) FILTER (WHERE v.due_date < $2::date), 0) AS overdue,
                  COUNT(*)::int AS documents
             FROM v_receivables v
             LEFT JOIN contacts c ON c.id = v.contact_id
            WHERE v.company_id = $1
            GROUP BY v.contact_id, c.name
           UNION ALL
           SELECT 'payable', v.contact_id,
                  COALESCE(c.name, 'Unknown'),
                  SUM(v.balance),
                  COALESCE(SUM(v.balance) FILTER (WHERE v.due_date < $2::date), 0),
                  COUNT(*)::int
             FROM v_payables v
             LEFT JOIN contacts c ON c.id = v.contact_id
            WHERE v.company_id = $1
            GROUP BY v.contact_id, c.name
         ) owed
        ORDER BY kind, total DESC`,
      [companyId, asOf],
    );
    const split = (kind: OwedRow['kind']) =>
      result.rows.filter((row) => row.kind === kind);
    const sum = (rows: OwedRow[]) => ({
      total: money2(rows.reduce((acc, r) => acc.plus(r.total), new Decimal(0))),
      overdue: money2(rows.reduce((acc, r) => acc.plus(r.overdue), new Decimal(0))),
    });
    const receivables = split('receivable');
    const payables = split('payable');
    return {
      asOf,
      receivables: { ...sum(receivables), byParty: receivables },
      payables: { ...sum(payables), byParty: payables },
    };
  });
}

// ---------------- Cash position ----------------

async function cashPositionData(companyId: string, asOf: string) {
  const result = await query<{
    accountId: string;
    code: string;
    name: string;
    subtype: string | null;
    balance: string;
  }>(
    `SELECT a.id AS "accountId", a.code, a.name, a.subtype,
            COALESCE(n.net, 0)::text AS balance
       FROM accounts a
       LEFT JOIN (
         SELECT l.account_id, SUM(l.debit - l.credit) AS net
           FROM ledger_daily l
           JOIN accounts la
             ON la.id = l.account_id AND la.company_id = $1
            AND la.type = 'asset' AND la.subtype IN ('bank','cash')
          WHERE l.company_id = $1 AND l.entry_date <= $2::date
          GROUP BY l.account_id
       ) n ON n.account_id = a.id
      WHERE a.company_id = $1 AND a.type = 'asset'
        AND a.subtype IN ('bank','cash') AND a.is_active = true
      ORDER BY a.code`,
    [companyId, asOf],
  );
  const accounts = result.rows.map((row) => ({ ...row, balance: money2(d(row.balance)) }));
  return {
    asOf,
    accounts,
    total: money2(accounts.reduce((acc, row) => acc.plus(row.balance), new Decimal(0))),
  };
}

export function cashPosition(companyId: string, input: Record<string, unknown>) {
  const asOf = parseDate(input.asOf ?? input.as_of, 'asOf');
  return cachedReport(companyId, 'cash-position', { asOf }, () =>
    cashPositionData(companyId, asOf),
  );
}

// ---------------- Dashboard ----------------

export async function dashboard(
  companyId: string,
): Promise<CachedReport<Record<string, unknown>>> {
  return cachedReport(companyId, 'dashboard', {}, async () => {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    const prevMonthStartDate = new Date(`${monthStart}T00:00:00Z`);
    prevMonthStartDate.setUTCMonth(prevMonthStartDate.getUTCMonth() - 1);
    const prevMonthStart = prevMonthStartDate.toISOString().slice(0, 10);

    interface MonthProjectRow {
      month: string;
      projectId: string | null;
      projectName: string | null;
      sales: string;
      expenses: string;
    }
    interface SectionRow {
      section: string;
      payload: Record<string, unknown>;
    }
    const [activity, sectionRows] = (await parallel([
      () =>
        query<MonthProjectRow>(
          `SELECT date_trunc('month', d.entry_date)::date::text AS month,
                  CASE WHEN d.project_id = '00000000-0000-0000-0000-000000000000'::uuid
                       THEN NULL ELSE d.project_id END AS "projectId",
                  p.name AS "projectName",
                  COALESCE(SUM(CASE WHEN a.type = 'income' THEN d.credit - d.debit ELSE 0 END),0)::text AS sales,
                  COALESCE(SUM(CASE WHEN a.type = 'expense' THEN d.debit - d.credit ELSE 0 END),0)::text AS expenses
             FROM ledger_daily d
             JOIN accounts a ON a.id = d.account_id
             LEFT JOIN projects p ON p.id = d.project_id
            WHERE d.company_id = $1 AND a.type IN ('income','expense')
              AND d.entry_date >= (date_trunc('month', CURRENT_DATE) - interval '11 months')::date
            GROUP BY 1, 2, 3`,
          [companyId],
        ).then((r) => r.rows),
      () =>
        query<SectionRow>(
          `WITH cash_lines AS (
             SELECT l.account_id, SUM(l.debit - l.credit) AS net
               FROM ledger_daily l
               JOIN accounts la ON la.id = l.account_id AND la.company_id = $1
                AND la.type = 'asset' AND la.subtype IN ('bank','cash')
              WHERE l.company_id = $1 AND l.entry_date <= $2::date
              GROUP BY l.account_id
           ), cash_accounts AS (
             SELECT a.id AS "accountId", a.code, a.name, a.subtype,
                    COALESCE(n.net, 0)::text AS balance
               FROM accounts a
               LEFT JOIN cash_lines n ON n.account_id = a.id
              WHERE a.company_id = $1 AND a.type = 'asset'
                AND a.subtype IN ('bank','cash') AND a.is_active = true
              ORDER BY a.code
           ), overdue AS (
             SELECT v.contact_id AS "contactId", COALESCE(c.name, 'Unknown') AS name,
                    v.number, v.balance::text AS balance,
                    v.days_overdue AS "daysOverdue"
               FROM v_receivables v
               LEFT JOIN contacts c ON c.id = v.contact_id
              WHERE v.company_id = $1 AND v.days_overdue > 0
              ORDER BY v.days_overdue DESC, v.balance DESC
              LIMIT 5
           )
           SELECT 'receivables' AS section, jsonb_build_object(
                    'total', COALESCE(SUM(v.balance),0),
                    'overdue', COALESCE(SUM(v.balance) FILTER (WHERE v.days_overdue > 0),0),
                    'count', COUNT(*)) AS payload
             FROM v_receivables v WHERE v.company_id = $1
           UNION ALL
           SELECT 'payables', jsonb_build_object(
                    'total', COALESCE(SUM(v.balance),0),
                    'overdue', COALESCE(SUM(v.balance) FILTER (WHERE v.days_overdue > 0),0),
                    'count', COUNT(*))
             FROM v_payables v WHERE v.company_id = $1
           UNION ALL
           SELECT 'overdue', jsonb_build_object(
                    'items', COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM overdue o), '[]'::jsonb))
           UNION ALL
           SELECT 'cash', jsonb_build_object(
                    'accounts', COALESCE((SELECT jsonb_agg(to_jsonb(ca) ORDER BY ca.code)
                                           FROM cash_accounts ca), '[]'::jsonb))`,
          [companyId, today],
        ).then((r) => r.rows),
    ])) as [MonthProjectRow[], SectionRow[]];

    const sections = new Map(sectionRows.map((row) => [row.section, row.payload]));
    const receivables = (sections.get('receivables') ?? {}) as {
      total: number; overdue: number; count: number;
    };
    const payables = (sections.get('payables') ?? {}) as {
      total: number; overdue: number; count: number;
    };
    const cashAccounts = ((sections.get('cash') ?? {}).accounts ?? []) as Array<{
      accountId: string; code: string; name: string; subtype: string | null; balance: string;
    }>;
    const cashTotal = cashAccounts.reduce((acc, row) => acc.plus(row.balance), new Decimal(0));
    const overdueInvoices = ((sections.get('overdue') ?? {}).items ?? []) as Array<{
      contactId: string; name: string; number: string; balance: string; daysOverdue: number;
    }>;

    const monthTotals = new Map<
      string,
      { sales: Decimal; expenses: Decimal }
    >();
    for (const row of activity) {
      const key = String(row.month).slice(0, 10);
      const entry = monthTotals.get(key) ?? { sales: new Decimal(0), expenses: new Decimal(0) };
      entry.sales = entry.sales.plus(row.sales);
      entry.expenses = entry.expenses.plus(row.expenses);
      monthTotals.set(key, entry);
    }
    const plFor = (month: string) => {
      const entry = monthTotals.get(month) ?? { sales: new Decimal(0), expenses: new Decimal(0) };
      return {
        sales: money2(entry.sales),
        expenses: money2(entry.expenses),
        profit: money2(entry.sales.minus(entry.expenses)),
      };
    };
    const thisMonth = plFor(monthStart);
    const lastMonth = plFor(prevMonthStart);

    const profitByProjectMap = new Map<
      string,
      { projectId: string; name: string; profit: Decimal }
    >();
    for (const row of activity) {
      if (String(row.month).slice(0, 10) !== monthStart || !row.projectId) continue;
      const profit = d(row.sales).minus(row.expenses);
      const entry = profitByProjectMap.get(row.projectId) ?? {
        projectId: row.projectId,
        name: row.projectName ?? 'Unknown',
        profit: new Decimal(0),
      };
      entry.profit = entry.profit.plus(profit);
      profitByProjectMap.set(row.projectId, entry);
    }
    const profitByProject = [...profitByProjectMap.values()]
      .sort((a, b) => b.profit.comparedTo(a.profit))
      .slice(0, 5)
      .map((row) => ({
        projectId: row.projectId,
        name: row.name,
        profit: money2(row.profit),
      }));

    const series = [...monthTotals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, totals]) => ({
        month,
        sales: money2(totals.sales),
        expenses: money2(totals.expenses),
      }));

    return {
      generatedAt: new Date().toISOString(),
      thisMonth,
      lastMonth,
      receivables: {
        total: money2(d(receivables.total)),
        overdue: money2(d(receivables.overdue)),
        count: receivables.count,
      },
      payables: {
        total: money2(d(payables.total)),
        overdue: money2(d(payables.overdue)),
        count: payables.count,
      },
      cash: { total: money2(cashTotal), accounts: cashAccounts.length },
      profitByProject,
      salesExpenseSeries: series,
      overdueInvoices: overdueInvoices.map((row) => ({
        contactId: row.contactId,
        contactName: row.name,
        number: row.number,
        balance: money2(d(row.balance)),
        daysOverdue: row.daysOverdue,
      })),
    };
  });
}
