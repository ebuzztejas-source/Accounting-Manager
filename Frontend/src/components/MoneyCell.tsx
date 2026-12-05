import { cn } from '../lib/cn';
import { formatTZS, isNegativeMoney } from '../lib/money';

interface MoneyCellProps {
  amount: string | undefined | null;
  currency?: string;
  className?: string;
  emphasizeNegative?: boolean;
}

export function MoneyCell({ amount, currency = 'TZS', className, emphasizeNegative }: MoneyCellProps) {
  const negative = amount ? isNegativeMoney(amount) : false;
  return (
    <span
      className={cn(
        'tabular-nums text-right inline-block whitespace-nowrap',
        emphasizeNegative && negative ? 'text-[#B91C1C]' : undefined,
        className
      )}
    >
      {formatTZS(amount, currency)}
    </span>
  );
}
