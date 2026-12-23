import { useQuery } from '@tanstack/react-query';
import { getActiveCompany } from '../../api/companies';
import { useAuth } from '../../auth/AuthContext';
import { formatDate } from '../../lib/dates';
import { normalizeMoney } from '../../lib/money';
import { useCompanyImage } from '../../hooks/useCompanyImage';

interface VoucherPrintSheetProps {
  number: string;
  date: string;
  payeeName: string;
  purpose: string;
  amount: string;
  accountName?: string;
  projectName?: string;
  siteName?: string;
  preparedBy?: string;
  approvedBy?: string;
  notes?: string;
}

function splitAmount(value: string): { shs: string; cts: string } {
  const fixed = normalizeMoney(value);
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const [intPart = '0', decRaw = '00'] = unsigned.split('.');
  const dec = (decRaw + '00').slice(0, 2);
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return { shs: `${negative ? '-' : ''}${withCommas}`, cts: dec };
}

/**
 * Print-only petty cash voucher document (TRA-style).
 * Rendered inside `.print-only`, so it only appears when printing.
 */
export function VoucherPrintSheet(props: VoucherPrintSheetProps) {
  const { companyId } = useAuth();
  const logoUrl = useCompanyImage('logo');
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => getActiveCompany(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  if (!company) return null;

  const { shs, cts } = splitAmount(props.amount);
  const projectSite = [props.projectName ? `Project: ${props.projectName}` : null, props.siteName ? `Site: ${props.siteName}` : null]
    .filter(Boolean)
    .join('   ');

  return (
    <div className="print-only print-sheet-a5 text-[#0F172A]">
      {/* Header: company left, title right */}
      <div className="flex items-start justify-between gap-6">
        <div className="max-w-[65%]">
          {logoUrl ? (
            <img src={logoUrl} alt="" className="h-12 w-auto object-contain mb-1" />
          ) : null}
          <div className="text-base font-bold">{company.name}</div>
          <div className="text-xs text-[#475569]">
            {[company.address, company.city].filter(Boolean).join(', ')}
          </div>
          <div className="text-xs font-semibold mt-0.5">
            {[company.tin ? `TIN: ${company.tin}` : null, company.vrn ? `VAT: ${company.vrn}` : null]
              .filter(Boolean)
              .join('   ')}
          </div>
          <div className="text-xs text-[#475569]">
            {[company.phone, company.email].filter(Boolean).join(' | ')}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-lg font-bold">PETTY CASH VOUCHER</div>
          <div className="text-xs font-semibold">No. {props.number || 'DRAFT'}</div>
          <div className="text-xs">Date: {formatDate(props.date)}</div>
        </div>
      </div>

      <div className="border-t-2 border-[#0F2A43] mt-3 pt-3">
        {/* particulars meta */}
        <div className="text-xs space-y-0.5 mb-2">
          <div>
            <span className="font-semibold">Paid To:</span> {props.payeeName || '—'}
          </div>
          {projectSite ? <div>{projectSite}</div> : null}
        </div>

        {/* voucher table */}
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-y-2 border-[#0F2A43]">
              <th className="py-1.5 pr-2 text-left font-bold">PARTICULARS</th>
              <th className="py-1.5 pr-2 text-left font-bold w-40">DEBIT ACCOUNT</th>
              <th className="py-1.5 pr-2 text-right font-bold w-24">SHS.</th>
              <th className="py-1.5 pr-2 text-right font-bold w-16">CTS.</th>
              <th className="py-1.5 text-left font-bold w-36">SIGNATURE</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-[#E2E8F0] align-top">
              <td className="py-2 pr-2">{props.purpose || '—'}</td>
              <td className="py-2 pr-2">{props.accountName || '—'}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{shs}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{cts}</td>
              <td className="py-2 border-b border-dashed border-[#94A3B8]" />
            </tr>
            <tr className="font-bold">
              <td className="py-1.5 pr-2" colSpan={2}>TOTAL</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{shs}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{cts}</td>
              <td className="py-1.5" />
            </tr>
          </tbody>
        </table>

        {props.notes ? <div className="text-xs mt-2">Notes: {props.notes}</div> : null}

        {/* signature lines */}
        <div className="grid grid-cols-3 gap-6 mt-10 text-xs">
          <div>
            <div className="border-t border-slate-400 pt-1">Receiver's Signature</div>
          </div>
          <div>
            <div className="border-t border-slate-400 pt-1">Phone Number</div>
          </div>
          <div>
            <div className="border-t border-slate-400 pt-1">
              Debit approved by{props.approvedBy ? ` — ${props.approvedBy}` : ''}
            </div>
            {props.preparedBy ? <div className="text-[11px] text-[#64748B] mt-1">Prepared by: {props.preparedBy}</div> : null}
          </div>
        </div>
      </div>

      {/* company contact footer */}
      <div className="text-center text-[11px] text-[#475569] mt-6">
        {[company.name, company.phone ? `Tel: ${company.phone}` : null, company.email]
          .filter(Boolean)
          .join('  ·  ')}
      </div>
    </div>
  );
}
