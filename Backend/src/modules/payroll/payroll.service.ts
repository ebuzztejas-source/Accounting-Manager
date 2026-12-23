import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import { postJournal, reverseJournal } from '../../lib/posting.js';
import {
  notifyPayrollRunOutcome,
  notifyPayrollRunSubmitted,
} from '../notifications/notifications.service.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  deleteDraftRecord,
  money,
  nextDocNumber,
  optionalText,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';
import {
  computePayrollItem,
  getStatutoryRates,
  planAdvanceRecovery,
  type PayrollComputation,
} from './calc.js';
import { getBankAccountRowForPayroll } from './payroll.helpers.js';

export interface PayrollRunView {
  id: string;
  companyId: string;
  number: string;
  periodYear: number;
  periodMonth: number;
  payDate: string;
  status: string;
  grossTotal: string;
  payeTotal: string;
  nssfEmployeeTotal: string;
  nssfEmployerTotal: string;
  sdlTotal: string;
  wcfTotal: string;
  advanceRecovered: string;
  netTotal: string;
  journalEntryId: string | null;
  approvedBy: string | null;
  approvedAt: unknown;
  createdBy: string | null;
  createdAt: unknown;
  itemCount?: number;
}

const runColumns = `r.id, r.company_id AS "companyId", r.number,
  r.period_year AS "periodYear", r.period_month AS "periodMonth",
  r.pay_date::text AS "payDate", r.status,
  r.gross_total::text AS "grossTotal", r.paye_total::text AS "payeTotal",
  r.nssf_employee_total::text AS "nssfEmployeeTotal",
  r.nssf_employer_total::text AS "nssfEmployerTotal",
  r.sdl_total::text AS "sdlTotal", r.wcf_total::text AS "wcfTotal",
  r.advance_recovered::text AS "advanceRecovered", r.net_total::text AS "netTotal",
  r.journal_entry_id AS "journalEntryId", r.approved_by AS "approvedBy",
  r.approved_at AS "approvedAt", r.created_by AS "createdBy",
  r.created_at AS "createdAt"`;

async function getRunRow(
  companyId: string,
  id: string,
  executor?: Queryable,
  forUpdate = false,
): Promise<PayrollRunView> {
  requireUuid(id, 'id');
  const result = await query<PayrollRunView>(
    `SELECT ${runColumns} FROM payroll_runs r
      WHERE r.id = $1 AND r.company_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The payroll run was not found.', {
      layer: 'repository/SQL',
    });
  }
  return row;
}

export async function listRuns(
  companyId: string,
  year: unknown,
  cursorValue: unknown,
): Promise<{ runs: PayrollRunView[]; nextCursor: string | null }> {
  const conditions = ['r.company_id = $1'];
  const values: unknown[] = [companyId];
  if (year !== undefined && year !== '') {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
        layer: 'route/validation',
      });
    }
    values.push(y);
    conditions.push(`r.period_year = $${values.length}`);
  }
  const limit = parseLimit(undefined);
  let periodKey: number | null = null;
  let cursorId: string | null = null;
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    periodKey = Number(cursor.createdAt);
    cursorId = cursor.id;
    if (!Number.isInteger(periodKey) || !cursorId) {
      throw new AppError('VALIDATION_ERROR', 'The pagination cursor is invalid.', {
        layer: 'route/validation',
      });
    }
    values.push(periodKey, cursorId);
    conditions.push(
      `(r.period_year * 100 + r.period_month, r.id) < ($${values.length - 1}::int, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<PayrollRunView>(
    `SELECT ${runColumns},
            (SELECT count(*)::int FROM payroll_items pi WHERE pi.payroll_run_id = r.id) AS "itemCount"
       FROM payroll_runs r
      WHERE ${conditions.join(' AND ')}
      ORDER BY r.period_year DESC, r.period_month DESC, r.id DESC
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const lastKey = last ? last.periodYear * 100 + last.periodMonth : 0;
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: String(lastKey), id: last.id }) : null;
  return { runs: page, nextCursor };
}

export async function getRun(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<PayrollRunView & { items?: PayrollItemView[] }> {
  const run = await getRunRow(companyId, id, executor);
  const items = await query<PayrollItemView>(
    `SELECT ${itemColumns()} ${itemJoins()} WHERE i.payroll_run_id = $1 ORDER BY e.full_name, e.id`,
    [id],
    executor,
  );
  return { ...run, items: items.rows };
}

const itemColumns = () => `i.id, i.payroll_run_id AS "payrollRunId", i.employee_id AS "employeeId",
  e.employee_no AS "employeeNo", e.full_name AS "employeeName",
  i.basic::text AS basic, i.allowances::text AS allowances, i.overtime::text AS overtime,
  i.gross::text AS gross, i.nssf_employee::text AS "nssfEmployee",
  i.taxable_income::text AS "taxableIncome", i.paye::text AS paye,
  i.other_deductions::text AS "otherDeductions",
  i.advance_recovery::text AS "advanceRecovery", i.net_pay::text AS "netPay",
  i.nssf_employer::text AS "nssfEmployer", i.sdl::text AS sdl, i.wcf::text AS wcf,
  i.project_id AS "projectId", i.site_id AS "siteId", i.notes,
  p.name AS "projectName", s.name AS "siteName"`;

const itemJoins = () => `FROM payroll_items i
   JOIN employees e ON e.id = i.employee_id
   LEFT JOIN projects p ON p.id = i.project_id
   LEFT JOIN sites s ON s.id = i.site_id`;

export interface PayrollItemView {
  id: string;
  payrollRunId: string;
  employeeId: string;
  employeeNo: string;
  employeeName: string;
  basic: string;
  allowances: string;
  overtime: string;
  gross: string;
  nssfEmployee: string;
  taxableIncome: string;
  paye: string;
  otherDeductions: string;
  advanceRecovery: string;
  netPay: string;
  nssfEmployer: string;
  sdl: string;
  wcf: string;
  projectId: string | null;
  siteId: string | null;
  projectName?: string | null;
  siteName?: string | null;
  notes: string | null;
}

interface EmployeePayrollRow {
  id: string;
  basicSalary: string;
  projectId: string | null;
  siteId: string | null;
}

async function generateItems(
  executor: Queryable,
  companyId: string,
  runId: string,
  payDate: string,
): Promise<void> {
  const employees = await query<EmployeePayrollRow>(
    `SELECT id, basic_salary::text AS "basicSalary",
            project_id AS "projectId", site_id AS "siteId"
       FROM employees
      WHERE company_id = $1 AND is_active = true
        AND (termination_date IS NULL OR termination_date > $2::date)
      ORDER BY employee_no
      FOR UPDATE`,
    [companyId, payDate],
    executor,
  );
  const rates = await getStatutoryRates(executor, companyId, payDate);
  const employeeIds = employees.rows.map((row) => row.id);

  // bulk-load recurring pay items and open advances for all employees at once
  const payItemTotals = new Map<string, { allowance: Decimal; deduction: Decimal }>();
  if (employeeIds.length > 0) {
    const payItems = await query<{ employeeId: string; kind: string; total: string }>(
      `SELECT employee_id AS "employeeId", kind, COALESCE(SUM(amount), 0)::text AS total
         FROM employee_pay_items
        WHERE company_id = $1 AND employee_id = ANY($2::uuid[]) AND is_active = true
        GROUP BY employee_id, kind`,
      [companyId, employeeIds],
      executor,
    );
    for (const row of payItems.rows) {
      const entry = payItemTotals.get(row.employeeId) ?? {
        allowance: new Decimal(0),
        deduction: new Decimal(0),
      };
      if (row.kind === 'allowance') entry.allowance = entry.allowance.plus(row.total);
      else entry.deduction = entry.deduction.plus(row.total);
      payItemTotals.set(row.employeeId, entry);
    }
  }

  const advancesByEmployee = new Map<
    string,
    Array<{ id: string; outstanding: Decimal; monthlyRecovery: Decimal }>
  >();
  if (employeeIds.length > 0) {
    const advances = await query<{
      id: string;
      employeeId: string;
      outstanding: string;
      monthlyRecovery: string;
    }>(
      `SELECT id, employee_id AS "employeeId",
              (amount - recovered)::text AS outstanding,
              monthly_recovery::text AS "monthlyRecovery"
         FROM salary_advances
        WHERE company_id = $1 AND employee_id = ANY($2::uuid[]) AND status = 'open'
        ORDER BY employee_id, advance_date, created_at
        FOR UPDATE`,
      [companyId, employeeIds],
      executor,
    );
    for (const row of advances.rows) {
      const list = advancesByEmployee.get(row.employeeId) ?? [];
      list.push({
        id: row.id,
        outstanding: new Decimal(row.outstanding),
        monthlyRecovery: new Decimal(row.monthlyRecovery),
      });
      advancesByEmployee.set(row.employeeId, list);
    }
  }

  const rows: unknown[][] = [];
  let grossTotal = new Decimal(0);
  let payeTotal = new Decimal(0);
  let nssfEmpTotal = new Decimal(0);
  let nssfErTotal = new Decimal(0);
  let sdlTotal = new Decimal(0);
  let wcfTotal = new Decimal(0);
  let advTotal = new Decimal(0);
  let netTotal = new Decimal(0);

  for (const employee of employees.rows) {
    const payItems = payItemTotals.get(employee.id);
    let advanceRecovery = new Decimal(0);
    for (const advance of advancesByEmployee.get(employee.id) ?? []) {
      advanceRecovery = advanceRecovery.plus(
        Decimal.min(advance.monthlyRecovery, advance.outstanding),
      );
    }
    const computed: PayrollComputation = computePayrollItem(
      {
        basic: new Decimal(employee.basicSalary),
        allowances: payItems?.allowance ?? new Decimal(0),
        overtime: new Decimal(0),
        otherDeductions: payItems?.deduction ?? new Decimal(0),
        advanceRecovery,
      },
      rates,
    );
    rows.push([
      runId,
      companyId,
      employee.id,
      computed.basic,
      computed.allowances,
      computed.overtime,
      computed.gross,
      computed.nssfEmployee,
      computed.taxableIncome,
      computed.paye,
      computed.otherDeductions,
      computed.advanceRecovery,
      computed.netPay,
      computed.nssfEmployer,
      computed.sdl,
      computed.wcf,
      employee.projectId,
      employee.siteId,
    ]);
    grossTotal = grossTotal.plus(computed.gross);
    payeTotal = payeTotal.plus(computed.paye);
    nssfEmpTotal = nssfEmpTotal.plus(computed.nssfEmployee);
    nssfErTotal = nssfErTotal.plus(computed.nssfEmployer);
    sdlTotal = sdlTotal.plus(computed.sdl);
    wcfTotal = wcfTotal.plus(computed.wcf);
    advTotal = advTotal.plus(computed.advanceRecovery);
    netTotal = netTotal.plus(computed.netPay);
  }

  if (rows.length > 0) {
    const params: unknown[] = [];
    const tuples = rows.map((row) => {
      const base = params.length + 1;
      params.push(...row);
      return `(${row.map((_, i) => `$${base + i}`).join(',')})`;
    });
    await query(
      `INSERT INTO payroll_items
         (payroll_run_id, company_id, employee_id, basic, allowances, overtime,
          gross, nssf_employee, taxable_income, paye, other_deductions,
          advance_recovery, net_pay, nssf_employer, sdl, wcf, project_id, site_id)
       VALUES ${tuples.join(', ')}`,
      params,
      executor,
    );
  }
  await query(
    `UPDATE payroll_runs SET gross_total=$3, paye_total=$4, nssf_employee_total=$5,
       nssf_employer_total=$6, sdl_total=$7, wcf_total=$8, advance_recovered=$9,
       net_total=$10, updated_at=now()
     WHERE id=$1 AND company_id=$2`,
    [
      runId,
      companyId,
      grossTotal.toFixed(2),
      payeTotal.toFixed(2),
      nssfEmpTotal.toFixed(2),
      nssfErTotal.toFixed(2),
      sdlTotal.toFixed(2),
      wcfTotal.toFixed(2),
      advTotal.toFixed(2),
      netTotal.toFixed(2),
    ],
    executor,
  );
}

export async function createRun(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  const year = Number(body.year);
  const month = Number(body.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
      layer: 'route/validation',
    });
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new AppError('VALIDATION_ERROR', 'month must be between 1 and 12.', {
      layer: 'route/validation',
    });
  }
  const payDate = parseDate(body.payDate ?? body.pay_date, 'payDate', true);
  const run = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ id: string }>(
        `SELECT id FROM payroll_runs
          WHERE company_id = $1 AND period_year = $2 AND period_month = $3`,
        [companyId, year, month],
        client,
      );
      if (existing.rows[0]) {
        throw new AppError('CONFLICT', 'A payroll run already exists for this month.', {
          details: { runId: existing.rows[0].id },
          layer: 'service',
        });
      }
      const number = await nextDocNumber(client, companyId, 'payroll', 'PAY', payDate);
      let runId: string;
      try {
        const inserted = await query<{ id: string }>(
          `INSERT INTO payroll_runs
             (company_id, number, period_year, period_month, pay_date, created_by)
           VALUES ($1, $2, $3, $4, $5::date, $6)
           RETURNING id`,
          [companyId, number, year, month, payDate, metadata.actorUserId],
          client,
        );
        runId = inserted.rows[0]!.id;
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw new AppError('CONFLICT', 'A payroll run already exists for this month.', {
            layer: 'repository/SQL',
          });
        }
        throw error;
      }
      await generateItems(client, companyId, runId, payDate);
      return getRun(companyId, runId, client);
    },
  );
  await notifyPayrollRunSubmitted(companyId, run, metadata.actorUserId);
  return run;
}

async function recomputeItem(
  executor: Queryable,
  companyId: string,
  run: PayrollRunView,
  itemId: string,
): Promise<void> {
  const item = await query<{
    id: string;
    employeeId: string;
    basic: string;
    allowances: string;
    overtime: string;
    otherDeductions: string;
    notes: string | null;
  }>(
    `SELECT id, employee_id AS "employeeId", basic::text AS basic,
            allowances::text AS allowances, overtime::text AS overtime,
            other_deductions::text AS "otherDeductions", notes
       FROM payroll_items WHERE id = $1 AND payroll_run_id = $2 AND company_id = $3`,
    [itemId, run.id, companyId],
    executor,
  );
  const row = item.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The payroll item was not found.', {
      layer: 'repository/SQL',
    });
  }
  const rates = await getStatutoryRates(executor, companyId, run.payDate);
  const recovery = await planAdvanceRecovery(executor, companyId, row.employeeId);
  const computed = computePayrollItem(
    {
      basic: new Decimal(row.basic),
      allowances: new Decimal(row.allowances),
      overtime: new Decimal(row.overtime),
      otherDeductions: new Decimal(row.otherDeductions),
      advanceRecovery: recovery.total,
    },
    rates,
  );
  await query(
    `UPDATE payroll_items SET gross=$4, nssf_employee=$5, taxable_income=$6, paye=$7,
       advance_recovery=$8, net_pay=$9, nssf_employer=$10, sdl=$11, wcf=$12
     WHERE id=$1 AND payroll_run_id=$2 AND company_id=$3`,
    [
      itemId,
      run.id,
      companyId,
      computed.gross,
      computed.nssfEmployee,
      computed.taxableIncome,
      computed.paye,
      computed.advanceRecovery,
      computed.netPay,
      computed.nssfEmployer,
      computed.sdl,
      computed.wcf,
    ],
    executor,
  );
}

async function refreshRunTotals(executor: Queryable, companyId: string, runId: string): Promise<void> {
  await query(
    `UPDATE payroll_runs r SET
       gross_total = t.gross, paye_total = t.paye,
       nssf_employee_total = t.nssf_emp, nssf_employer_total = t.nssf_er,
       sdl_total = t.sdl, wcf_total = t.wcf,
       advance_recovered = t.adv, net_total = t.net, updated_at = now()
      FROM (
        SELECT COALESCE(SUM(gross),0)::numeric(18,2) AS gross,
               COALESCE(SUM(paye),0)::numeric(18,2) AS paye,
               COALESCE(SUM(nssf_employee),0)::numeric(18,2) AS nssf_emp,
               COALESCE(SUM(nssf_employer),0)::numeric(18,2) AS nssf_er,
               COALESCE(SUM(sdl),0)::numeric(18,2) AS sdl,
               COALESCE(SUM(wcf),0)::numeric(18,2) AS wcf,
               COALESCE(SUM(advance_recovery),0)::numeric(18,2) AS adv,
               COALESCE(SUM(net_pay),0)::numeric(18,2) AS net
          FROM payroll_items WHERE payroll_run_id = $1 AND company_id = $2
      ) t
     WHERE r.id = $1 AND r.company_id = $2`,
    [runId, companyId],
    executor,
  );
}

export async function patchItem(
  companyId: string,
  runId: string,
  itemId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  requireUuid(runId, 'id');
  requireUuid(itemId, 'itemId');
  const overtime =
    body.overtime === undefined ? undefined : money(body.overtime, 'overtime');
  const otherDeductions =
    body.otherDeductions === undefined && body.other_deductions === undefined
      ? undefined
      : money(body.otherDeductions ?? body.other_deductions, 'otherDeductions');
  const notes =
    body.notes === undefined ? undefined : optionalText(body.notes, 'notes', 2000);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const run = await getRunRow(companyId, runId, client, true);
      if (run.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft payroll runs can be edited.', {
          details: { status: run.status },
          layer: 'service',
        });
      }
      const item = await query<{ id: string }>(
        `SELECT id FROM payroll_items WHERE id = $1 AND payroll_run_id = $2 AND company_id = $3`,
        [itemId, runId, companyId],
        client,
      );
      if (!item.rows[0]) {
        throw new AppError('NOT_FOUND', 'The payroll item was not found.', {
          layer: 'repository/SQL',
        });
      }
      const sets: string[] = [];
      const values: unknown[] = [itemId, runId, companyId];
      if (overtime !== undefined) {
        if (overtime.isNegative()) {
          throw new AppError('VALIDATION_ERROR', 'overtime cannot be negative.', {
            layer: 'route/validation',
          });
        }
        values.push(round2(overtime));
        sets.push(`overtime = $${values.length}`);
      }
      if (otherDeductions !== undefined) {
        if (otherDeductions.isNegative()) {
          throw new AppError('VALIDATION_ERROR', 'otherDeductions cannot be negative.', {
            layer: 'route/validation',
          });
        }
        values.push(round2(otherDeductions));
        sets.push(`other_deductions = $${values.length}`);
      }
      if (notes !== undefined) {
        values.push(notes);
        sets.push(`notes = $${values.length}`);
      }
      if (sets.length > 0) {
        await query(
          `UPDATE payroll_items SET ${sets.join(', ')}
            WHERE id = $1 AND payroll_run_id = $2 AND company_id = $3`,
          values,
          client,
        );
      }
      await recomputeItem(client, companyId, run, itemId);
      await refreshRunTotals(client, companyId, runId);
      return getRunRow(companyId, runId, client);
    },
  );
}

export async function recalculateRun(
  companyId: string,
  runId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  requireUuid(runId, 'id');
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const run = await getRunRow(companyId, runId, client, true);
      if (run.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft payroll runs can be recalculated.', {
          details: { status: run.status },
          layer: 'service',
        });
      }
      const items = await query<{ id: string }>(
        `SELECT id FROM payroll_items WHERE payroll_run_id = $1 AND company_id = $2`,
        [runId, companyId],
        client,
      );
      for (const item of items.rows) {
        await recomputeItem(client, companyId, run, item.id);
      }
      await refreshRunTotals(client, companyId, runId);
      return getRunRow(companyId, runId, client);
    },
  );
}

async function applyAdvanceRecoveries(
  executor: Queryable,
  companyId: string,
  runId: string,
  itemId: string,
  employeeId: string,
  amount: Decimal,
): Promise<void> {
  if (amount.lte(0)) return;
  const advances = await query<{ id: string; outstanding: string; monthlyRecovery: string }>(
    `SELECT id, (amount - recovered)::text AS outstanding,
            monthly_recovery::text AS "monthlyRecovery"
       FROM salary_advances
      WHERE company_id = $1 AND employee_id = $2 AND status = 'open'
      ORDER BY advance_date, created_at
      FOR UPDATE`,
    [companyId, employeeId],
    executor,
  );
  let remaining = amount;
  for (const advance of advances.rows) {
    if (remaining.lte(0)) break;
    const cap = Decimal.min(new Decimal(advance.monthlyRecovery), new Decimal(advance.outstanding));
    const apply = Decimal.min(cap, remaining);
    if (apply.lte(0)) continue;
    await query(
      `UPDATE salary_advances
          SET recovered = recovered + $3::numeric,
              status = CASE WHEN recovered + $3::numeric >= amount THEN 'recovered' ELSE status END,
              updated_at = now()
        WHERE id = $1 AND company_id = $2`,
      [advance.id, companyId, apply.toFixed(2)],
      executor,
    );
    await query(
      `INSERT INTO payroll_advance_recoveries
         (company_id, payroll_run_id, payroll_item_id, advance_id, amount)
       VALUES ($1, $2, $3, $4, $5)`,
      [companyId, runId, itemId, advance.id, apply.toFixed(2)],
      executor,
    );
    remaining = remaining.minus(apply);
  }
}

async function reverseAdvanceRecoveries(
  executor: Queryable,
  companyId: string,
  runId: string,
): Promise<void> {
  const recoveries = await query<{ advanceId: string; amount: string }>(
    `SELECT advance_id AS "advanceId", amount::text AS amount
       FROM payroll_advance_recoveries
      WHERE company_id = $1 AND payroll_run_id = $2`,
    [companyId, runId],
    executor,
  );
  const byAdvance = new Map<string, Decimal>();
  for (const row of recoveries.rows) {
    byAdvance.set(
      row.advanceId,
      (byAdvance.get(row.advanceId) ?? new Decimal(0)).plus(row.amount),
    );
  }
  for (const [advanceId, total] of byAdvance) {
    await query(
      `UPDATE salary_advances
          SET recovered = GREATEST(recovered - $3::numeric, 0),
              status = CASE WHEN status = 'recovered' AND recovered - $3::numeric < amount
                            THEN 'open' ELSE status END,
              updated_at = now()
        WHERE id = $1 AND company_id = $2`,
      [advanceId, companyId, total.toFixed(2)],
      executor,
    );
  }
  await query(
    `DELETE FROM payroll_advance_recoveries WHERE company_id = $1 AND payroll_run_id = $2`,
    [companyId, runId],
    executor,
  );
}

export async function approveRun(
  companyId: string,
  runId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  requireUuid(runId, 'id');
  const approved = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const run = await getRunRow(companyId, runId, client, true);
      if (run.status !== 'draft') {
        throw new AppError('CONFLICT', 'Only draft payroll runs can be approved.', {
          details: { status: run.status },
          layer: 'service',
        });
      }
      const items = await query<PayrollItemView>(
        `SELECT ${itemColumns()} ${itemJoins()} WHERE i.payroll_run_id = $1`,
        [runId],
        client,
      );
      if (items.rows.length === 0) {
        throw new AppError('CONFLICT', 'The payroll run has no items.', { layer: 'service' });
      }

      // one journal line set per employee, tagged with that employee's project/site
      const lines: Record<string, unknown>[] = [];
      for (const item of items.rows) {
        const gross = new Decimal(item.gross);
        const nssfEr = new Decimal(item.nssfEmployer);
        const sdl = new Decimal(item.sdl);
        const wcf = new Decimal(item.wcf);
        const paye = new Decimal(item.paye);
        const nssfEe = new Decimal(item.nssfEmployee);
        const adv = new Decimal(item.advanceRecovery);
        const other = new Decimal(item.otherDeductions);
        const net = new Decimal(item.netPay);
        const nssfPayable = nssfEe.plus(nssfEr);
        lines.push(
          { systemKey: 'SALARY_EXPENSE', debit: gross.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `Salary ${item.employeeNo}` },
          { systemKey: 'NSSF_EXPENSE', debit: nssfEr.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `Employer NSSF ${item.employeeNo}` },
          { systemKey: 'SDL_EXPENSE', debit: sdl.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `SDL ${item.employeeNo}` },
          { systemKey: 'WCF_EXPENSE', debit: wcf.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `WCF ${item.employeeNo}` },
          { systemKey: 'PAYE_PAYABLE', credit: paye.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `PAYE ${item.employeeNo}` },
          { systemKey: 'NSSF_PAYABLE', credit: nssfPayable.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `NSSF ${item.employeeNo}` },
          { systemKey: 'SDL_PAYABLE', credit: sdl.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `SDL payable ${item.employeeNo}` },
          { systemKey: 'WCF_PAYABLE', credit: wcf.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `WCF payable ${item.employeeNo}` },
          { systemKey: 'STAFF_ADVANCES', credit: adv.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `Advance recovery ${item.employeeNo}` },
          { systemKey: 'OTHER_DEDUCTIONS', credit: other.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `Other deductions ${item.employeeNo}` },
          { systemKey: 'SALARY_PAYABLE', credit: net.toFixed(2), projectId: item.projectId, siteId: item.siteId, description: `Net pay ${item.employeeNo}` },
        );
      }
      // drop zero-amount lines (postJournal requires exactly one side > 0)
      const nonZero = lines.filter((line) => {
        const d = new Decimal(String(line.debit ?? 0));
        const c = new Decimal(String(line.credit ?? 0));
        return d.gt(0) !== c.gt(0);
      });
      if (nonZero.length < 2) {
        throw new AppError('CONFLICT', 'The payroll run produced no journal lines.', {
          layer: 'service',
        });
      }
      const posted = await postJournal(client, {
        companyId,
        date: run.payDate,
        memo: `Payroll ${run.number} ${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}`,
        sourceType: 'payroll',
        sourceId: runId,
        userId: metadata.actorUserId,
        lines: nonZero,
      });
      // apply advance recoveries per item
      for (const item of items.rows) {
        await applyAdvanceRecoveries(
          client,
          companyId,
          runId,
          item.id,
          item.employeeId,
          new Decimal(item.advanceRecovery),
        );
      }
      await query(
        `UPDATE payroll_runs SET status='approved', journal_entry_id=$3,
           approved_by=$4, approved_at=now(), updated_at=now()
         WHERE id=$1 AND company_id=$2`,
        [runId, companyId, posted.entryId, metadata.actorUserId],
        client,
      );
      return getRunRow(companyId, runId, client);
    },
  );
  await notifyPayrollRunOutcome(companyId, approved, 'approved', metadata.actorUserId);
  return approved;
}

export async function payRun(
  companyId: string,
  runId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  requireUuid(runId, 'id');
  const bankAccountId = requireUuid(body.bankAccountId ?? body.bank_account_id, 'bankAccountId');
  const payDate = parseDate(body.date ?? body.payDate ?? body.pay_date, 'date', true);
  const paid = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const run = await getRunRow(companyId, runId, client, true);
      if (run.status !== 'approved') {
        throw new AppError('CONFLICT', 'Only approved payroll runs can be paid.', {
          details: { status: run.status },
          layer: 'service',
        });
      }
      const bank = await getBankAccountRowForPayroll(client, companyId, bankAccountId);
      const net = new Decimal(run.netTotal);
      if (net.lte(0)) {
        throw new AppError('CONFLICT', 'The payroll run has no net pay to disburse.', {
          layer: 'service',
        });
      }
      const posted = await postJournal(client, {
        companyId,
        date: payDate,
        memo: `Payroll payment ${run.number}`,
        sourceType: 'payroll',
        sourceId: runId,
        userId: metadata.actorUserId,
        lines: [
          { systemKey: 'SALARY_PAYABLE', debit: net.toFixed(2), description: 'Salaries paid' },
          { account: bank.accountId, credit: net.toFixed(2), description: 'Payroll bank payment' },
        ],
      });
      await query(
        `UPDATE payroll_runs SET status='paid', journal_entry_id=$3, updated_at=now()
         WHERE id=$1 AND company_id=$2`,
        [runId, companyId, posted.entryId],
        client,
      );
      return getRunRow(companyId, runId, client);
    },
  );
  await notifyPayrollRunOutcome(companyId, paid, 'paid', metadata.actorUserId);
  return paid;
}

export async function voidRun(
  companyId: string,
  runId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayrollRunView> {
  requireUuid(runId, 'id');
  const reason = optionalText(body.reason, 'reason', 500);
  const voided = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const run = await getRunRow(companyId, runId, client, true);
      if (run.status === 'paid' || run.status === 'void') {
        throw new AppError('CONFLICT', 'A paid or cancelled payroll run cannot be cancelled.', {
          details: { status: run.status },
          layer: 'service',
        });
      }
      if (run.journalEntryId) {
        await reverseJournal(client, run.journalEntryId, {
          date: run.payDate,
          reason: reason ?? `Payroll run ${run.number} cancelled`,
          userId: metadata.actorUserId,
        });
      }
      await reverseAdvanceRecoveries(client, companyId, runId);
      await query(
        `UPDATE payroll_runs SET status='void', updated_at=now()
         WHERE id=$1 AND company_id=$2`,
        [runId, companyId],
        client,
      );
      return getRunRow(companyId, runId, client);
    },
  );
  await notifyPayrollRunOutcome(companyId, voided, 'void', metadata.actorUserId);
  return voided;
}

export async function deleteRun(
  companyId: string,
  runId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<void> {
  requireUuid(runId, 'id');
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    (client) =>
      deleteDraftRecord(client, {
        table: 'payroll_runs',
        label: 'payroll run',
        companyId,
        id: runId,
      }),
  );
}

export async function getPayslip(
  companyId: string,
  runId: string,
  employeeId: string,
): Promise<Record<string, unknown>> {
  requireUuid(runId, 'id');
  requireUuid(employeeId, 'employeeId');
  const run = await getRunRow(companyId, runId);
  const item = await query<PayrollItemView>(
    `SELECT ${itemColumns()} ${itemJoins()}
      WHERE i.payroll_run_id = $1 AND i.employee_id = $2 AND i.company_id = $3`,
    [runId, employeeId, companyId],
  );
  const row = item.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The payslip was not found.', { layer: 'repository/SQL' });
  }
  const employee = await query<Record<string, unknown>>(
    `SELECT id, employee_no AS "employeeNo", full_name AS "fullName", job_title AS "jobTitle",
            department, nida_no AS "nidaNo", tin, nssf_no AS "nssfNo",
            bank_name AS "bankName", bank_account AS "bankAccount"
       FROM employees WHERE id = $1 AND company_id = $2`,
    [employeeId, companyId],
  );
  return {
    run: {
      id: run.id,
      number: run.number,
      periodYear: run.periodYear,
      periodMonth: run.periodMonth,
      payDate: run.payDate,
      status: run.status,
    },
    employee: employee.rows[0],
    item: row,
  };
}

export async function payrollRegister(
  companyId: string,
  year: number,
  month: number,
): Promise<Record<string, unknown>> {
  const result = await query<PayrollItemView>(
    `SELECT ${itemColumns()} ${itemJoins()}
       JOIN payroll_runs r ON r.id = i.payroll_run_id
      WHERE i.company_id = $1 AND r.period_year = $2 AND r.period_month = $3
      ORDER BY e.employee_no`,
    [companyId, year, month],
  );
  const totals = result.rows.reduce(
    (acc, row) => ({
      gross: acc.gross.plus(row.gross),
      paye: acc.paye.plus(row.paye),
      nssfEmployee: acc.nssfEmployee.plus(row.nssfEmployee),
      nssfEmployer: acc.nssfEmployer.plus(row.nssfEmployer),
      sdl: acc.sdl.plus(row.sdl),
      wcf: acc.wcf.plus(row.wcf),
      advanceRecovery: acc.advanceRecovery.plus(row.advanceRecovery),
      netPay: acc.netPay.plus(row.netPay),
      otherDeductions: acc.otherDeductions.plus(row.otherDeductions),
    }),
    {
      gross: new Decimal(0),
      paye: new Decimal(0),
      nssfEmployee: new Decimal(0),
      nssfEmployer: new Decimal(0),
      sdl: new Decimal(0),
      wcf: new Decimal(0),
      advanceRecovery: new Decimal(0),
      netPay: new Decimal(0),
      otherDeductions: new Decimal(0),
    },
  );
  return {
    year,
    month,
    items: result.rows,
    totals: {
      gross: totals.gross.toFixed(2),
      paye: totals.paye.toFixed(2),
      nssfEmployee: totals.nssfEmployee.toFixed(2),
      nssfEmployer: totals.nssfEmployer.toFixed(2),
      sdl: totals.sdl.toFixed(2),
      wcf: totals.wcf.toFixed(2),
      advanceRecovery: totals.advanceRecovery.toFixed(2),
      otherDeductions: totals.otherDeductions.toFixed(2),
      netPay: totals.netPay.toFixed(2),
    },
  };
}

export async function statutoryReport(
  companyId: string,
  year: number,
  month: number,
): Promise<Record<string, unknown>> {
  const result = await query<PayrollItemView>(
    `SELECT ${itemColumns()} ${itemJoins()}
       JOIN payroll_runs r ON r.id = i.payroll_run_id
      WHERE i.company_id = $1 AND r.period_year = $2 AND r.period_month = $3
        AND r.status IN ('approved','paid')
      ORDER BY e.employee_no`,
    [companyId, year, month],
  );
  const byEmployee = result.rows.map((row) => ({
    employeeId: row.employeeId,
    employeeNo: row.employeeNo,
    employeeName: row.employeeName,
    gross: row.gross,
    paye: row.paye,
    nssfEmployee: row.nssfEmployee,
    nssfEmployer: row.nssfEmployer,
    sdl: row.sdl,
    wcf: row.wcf,
  }));
  const totals = byEmployee.reduce(
    (acc, row) => ({
      paye: acc.paye.plus(row.paye),
      nssfEmployee: acc.nssfEmployee.plus(row.nssfEmployee),
      nssfEmployer: acc.nssfEmployer.plus(row.nssfEmployer),
      nssfTotal: acc.nssfTotal.plus(row.nssfEmployee).plus(row.nssfEmployer),
      sdl: acc.sdl.plus(row.sdl),
      wcf: acc.wcf.plus(row.wcf),
    }),
    { paye: new Decimal(0), nssfEmployee: new Decimal(0), nssfEmployer: new Decimal(0), nssfTotal: new Decimal(0), sdl: new Decimal(0), wcf: new Decimal(0) },
  );
  return {
    year,
    month,
    totals: {
      paye: totals.paye.toFixed(2),
      nssfEmployee: totals.nssfEmployee.toFixed(2),
      nssfEmployer: totals.nssfEmployer.toFixed(2),
      nssfTotal: totals.nssfTotal.toFixed(2),
      sdl: totals.sdl.toFixed(2),
      wcf: totals.wcf.toFixed(2),
    },
    byEmployee,
  };
}
