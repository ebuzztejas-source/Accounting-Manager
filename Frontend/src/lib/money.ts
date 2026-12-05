import Decimal from 'decimal.js';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export type MoneyString = string;

export function toDecimal(value: string | number | Decimal | undefined | null): Decimal {
  if (value === undefined || value === null || value === '') {
    return new Decimal(0);
  }
  try {
    const cleaned = typeof value === 'string' ? value.replace(/,/g, '').trim() : value;
    if (cleaned === '' || cleaned === '-') return new Decimal(0);
    return new Decimal(cleaned);
  } catch {
    return new Decimal(0);
  }
}

export function normalizeMoney(value: string | number | Decimal | undefined | null): MoneyString {
  return toDecimal(value).toFixed(2);
}

export function addMoney(a: string, b: string): MoneyString {
  return toDecimal(a).plus(toDecimal(b)).toFixed(2);
}

export function subMoney(a: string, b: string): MoneyString {
  return toDecimal(a).minus(toDecimal(b)).toFixed(2);
}

export function mulMoney(a: string, b: string): MoneyString {
  return toDecimal(a).times(toDecimal(b)).toFixed(2);
}

export function divMoney(a: string, b: string): MoneyString {
  const divisor = toDecimal(b);
  if (divisor.isZero()) return '0.00';
  return toDecimal(a).dividedBy(divisor).toFixed(2);
}

export function sumMoney(values: readonly string[]): MoneyString {
  return values.reduce((acc, v) => acc.plus(toDecimal(v)), new Decimal(0)).toFixed(2);
}

export function cmpMoney(a: string, b: string): number {
  return toDecimal(a).comparedTo(toDecimal(b));
}

export function isZeroMoney(a: string): boolean {
  return toDecimal(a).isZero();
}

export function isPositiveMoney(a: string): boolean {
  return toDecimal(a).greaterThan(0);
}

export function isNegativeMoney(a: string): boolean {
  return toDecimal(a).lessThan(0);
}

export function absMoney(a: string): MoneyString {
  return toDecimal(a).abs().toFixed(2);
}

export function minMoney(a: string, b: string): MoneyString {
  const da = toDecimal(a);
  const db = toDecimal(b);
  return (da.lessThanOrEqualTo(db) ? da : db).toFixed(2);
}

export function percentChange(current: string, previous: string): { pct: string; direction: 'up' | 'down' | 'flat' } {
  const cur = toDecimal(current);
  const prev = toDecimal(previous);
  if (prev.isZero()) {
    if (cur.isZero()) return { pct: '0.0%', direction: 'flat' };
    return { pct: '+100.0%', direction: 'up' };
  }
  const diff = cur.minus(prev).dividedBy(prev.abs()).times(100);
  const rounded = diff.toFixed(1);
  if (diff.greaterThan(0)) return { pct: `+${rounded}%`, direction: 'up' };
  if (diff.lessThan(0)) return { pct: `${rounded}%`, direction: 'down' };
  return { pct: '0.0%', direction: 'flat' };
}

export function formatMoneyNumber(value: string | undefined | null): string {
  const fixed = normalizeMoney(value);
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const [intPart, decPart] = unsigned.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${withCommas}.${decPart}`;
}

export function formatTZS(value: string | undefined | null, currency = 'TZS'): string {
  const formatted = formatMoneyNumber(value);
  const prefix = currency === 'TZS' ? 'TSh' : currency;
  if (formatted.startsWith('-')) {
    return `-${prefix} ${formatted.slice(1)}`;
  }
  return `${prefix} ${formatted}`;
}

export function parseMoneyInput(raw: string): string {
  const stripped = raw.replace(/[^0-9.-]/g, '');
  if (!stripped || stripped === '-' || stripped === '.') return '0.00';
  return normalizeMoney(stripped);
}

export function calculateLineAmounts(qty: string, unitPrice: string, vatRatePercent: string): {
  lineSubtotal: MoneyString;
  vatAmount: MoneyString;
  lineTotal: MoneyString;
} {
  const sub = toDecimal(qty).times(toDecimal(unitPrice));
  const vat = sub.times(toDecimal(vatRatePercent)).dividedBy(100);
  const total = sub.plus(vat);
  return {
    lineSubtotal: sub.toFixed(2),
    vatAmount: vat.toFixed(2),
    lineTotal: total.toFixed(2),
  };
}
