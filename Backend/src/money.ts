import Decimal from 'decimal.js';

Decimal.set({ rounding: Decimal.ROUND_HALF_UP });

export interface LineAmounts {
  subtotal: Decimal;
  tax: Decimal;
  total: Decimal;
}

function rounded(value: Decimal.Value): Decimal {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function lineAmounts(
  qty: Decimal.Value,
  price: Decimal.Value,
  taxRate: Decimal.Value,
): LineAmounts {
  const subtotal = rounded(new Decimal(qty).mul(price));
  const tax = rounded(subtotal.mul(taxRate).div(100));
  return { subtotal, tax, total: rounded(subtotal.plus(tax)) };
}

export function sum(values: Iterable<Decimal.Value>): Decimal {
  let total = new Decimal(0);
  for (const value of values) total = total.plus(value);
  return rounded(total);
}

export function toDb(value: Decimal.Value): string {
  return rounded(value).toFixed(2);
}

export function fromDb(value: string): Decimal {
  return new Decimal(value);
}
