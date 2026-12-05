import { formatTZS } from '../lib/money';

interface TotalsBoxProps {
  subtotal: string;
  vatTotal: string;
  total: string;
  paidAmount?: string;
  balanceDue?: string;
  currency?: string;
}

export function TotalsBox({
  subtotal,
  vatTotal,
  total,
  paidAmount,
  balanceDue,
  currency = 'TZS',
}: TotalsBoxProps) {
  return (
    <div className="card-surface p-4 space-y-2 text-sm">
      <div className="flex items-center justify-between text-[#64748B]">
        <span>Subtotal (Excl. VAT)</span>
        <span className="tabular-nums text-[#0F172A] font-medium">{formatTZS(subtotal, currency)}</span>
      </div>
      <div className="flex items-center justify-between text-[#64748B]">
        <span>VAT (18%)</span>
        <span className="tabular-nums text-[#0F172A] font-medium">{formatTZS(vatTotal, currency)}</span>
      </div>
      <div className="border-t border-[#E2E8F0] pt-2 flex items-center justify-between font-semibold text-[#0F172A]">
        <span>Total</span>
        <span className="tabular-nums text-base">{formatTZS(total, currency)}</span>
      </div>
      {paidAmount !== undefined && (
        <div className="flex items-center justify-between text-[#15803D]">
          <span>Amount Paid</span>
          <span className="tabular-nums font-medium">{formatTZS(paidAmount, currency)}</span>
        </div>
      )}
      {balanceDue !== undefined && (
        <div className="border-t border-[#E2E8F0] pt-2 flex items-center justify-between font-semibold text-[#0F172A]">
          <span>Balance Due</span>
          <span className="tabular-nums text-base text-[#1E5AA8]">{formatTZS(balanceDue, currency)}</span>
        </div>
      )}
    </div>
  );
}
