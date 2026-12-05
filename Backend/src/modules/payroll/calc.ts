import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, type Queryable } from '../../db.js';
import { round2 } from '../sales/common.js';

export interface PayeBand {
  over: string;
  rate: string;
  base: string;
}

export interface StatutoryRates {
  paye: { bands: PayeBand[] };
  nssf: { employeeRate: Decimal; employerRate: Decimal };
  sdl: Decimal;
  wcf: Decimal;
}

interface RateRow {
  code: string;
  config: unknown;
}

function asDecimal(value: unknown, fallback = '0'): Decimal {
  try {
    return new Decimal(String(value ?? fallback));
  } catch {
    return new Decimal(fallback);
  }
}

/** Latest statutory_rates row per code effective on `date`; company rows beat NULL defaults. */
export async function getStatutoryRates(
  executor: Queryable,
  companyId: string,
  date: string,
): Promise<StatutoryRates> {
  const result = await query<RateRow>(
    `SELECT DISTINCT ON (code) code, config
       FROM statutory_rates
      WHERE code IN ('PAYE','NSSF','SDL','WCF')
        AND effective_from <= $2::date
        AND (company_id = $1 OR company_id IS NULL)
      ORDER BY code, (company_id IS NULL), effective_from DESC`,
    [companyId, date],
    executor,
  );
  const byCode = new Map(result.rows.map((row) => [row.code, row.config]));

  const payeConfig = (byCode.get('PAYE') ?? {}) as { bands?: unknown };
  const bandsRaw = Array.isArray(payeConfig.bands) ? payeConfig.bands : [];
  const bands: PayeBand[] = bandsRaw
    .map((band) => {
      const b = band as Record<string, unknown>;
      return {
        over: asDecimal(b.over).toFixed(2),
        rate: asDecimal(b.rate).toFixed(6),
        base: asDecimal(b.base).toFixed(2),
      };
    })
    .sort((a, b) => new Decimal(a.over).cmp(new Decimal(b.over)));
  if (bands.length === 0) {
    throw new AppError('INTERNAL', 'PAYE statutory rates are not configured.', {
      layer: 'service',
    });
  }

  const nssfConfig = (byCode.get('NSSF') ?? {}) as Record<string, unknown>;
  const sdlConfig = (byCode.get('SDL') ?? {}) as Record<string, unknown>;
  const wcfConfig = (byCode.get('WCF') ?? {}) as Record<string, unknown>;
  return {
    paye: { bands },
    nssf: {
      employeeRate: asDecimal(nssfConfig.employee_rate ?? nssfConfig.employeeRate),
      employerRate: asDecimal(nssfConfig.employer_rate ?? nssfConfig.employerRate),
    },
    sdl: asDecimal(sdlConfig.rate),
    wcf: asDecimal(wcfConfig.rate),
  };
}

/** Highest band whose `over` is strictly below taxable income. */
export function payeFor(taxable: Decimal, bands: PayeBand[]): Decimal {
  let applicable = bands[0]!;
  for (const band of bands) {
    if (taxable.greaterThan(new Decimal(band.over))) applicable = band;
    else break;
  }
  return new Decimal(applicable.base).plus(
    new Decimal(applicable.rate).times(taxable.minus(new Decimal(applicable.over))),
  );
}

export interface PayrollComputation {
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
}

export function computePayrollItem(
  input: {
    basic: Decimal;
    allowances: Decimal;
    overtime: Decimal;
    otherDeductions: Decimal;
    advanceRecovery: Decimal;
  },
  rates: StatutoryRates,
): PayrollComputation {
  const gross = round2Raw(input.basic.plus(input.allowances).plus(input.overtime));
  const nssfEmployee = round2Raw(gross.times(rates.nssf.employeeRate));
  const taxableIncome = round2Raw(gross.minus(nssfEmployee));
  const paye = round2Raw(payeFor(taxableIncome, rates.paye.bands));
  const nssfEmployer = round2Raw(gross.times(rates.nssf.employerRate));
  const sdl = round2Raw(gross.times(rates.sdl));
  const wcf = round2Raw(gross.times(rates.wcf));
  const netPay = round2Raw(
    gross
      .minus(nssfEmployee)
      .minus(paye)
      .minus(input.otherDeductions)
      .minus(input.advanceRecovery),
  );
  return {
    basic: input.basic.toFixed(2),
    allowances: input.allowances.toFixed(2),
    overtime: input.overtime.toFixed(2),
    gross: gross.toFixed(2),
    nssfEmployee: nssfEmployee.toFixed(2),
    taxableIncome: taxableIncome.toFixed(2),
    paye: paye.toFixed(2),
    otherDeductions: input.otherDeductions.toFixed(2),
    advanceRecovery: input.advanceRecovery.toFixed(2),
    netPay: netPay.toFixed(2),
    nssfEmployer: nssfEmployer.toFixed(2),
    sdl: sdl.toFixed(2),
    wcf: wcf.toFixed(2),
  };
}

function round2Raw(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** FIFO advance recovery: min(monthly_recovery, outstanding) per open advance, oldest first. */
export async function planAdvanceRecovery(
  executor: Queryable,
  companyId: string,
  employeeId: string,
): Promise<{ total: Decimal; allocations: Array<{ advanceId: string; amount: Decimal }> }> {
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
  const allocations: Array<{ advanceId: string; amount: Decimal }> = [];
  let total = new Decimal(0);
  for (const advance of advances.rows) {
    const outstanding = new Decimal(advance.outstanding);
    const recovery = Decimal.min(new Decimal(advance.monthlyRecovery), outstanding);
    if (recovery.lte(0)) continue;
    allocations.push({ advanceId: advance.id, amount: recovery });
    total = total.plus(recovery);
  }
  return { total, allocations };
}

export { round2 };
