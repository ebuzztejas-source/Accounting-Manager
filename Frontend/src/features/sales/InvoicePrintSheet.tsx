import { useQuery } from '@tanstack/react-query';
import { getContact } from '../../api/contacts';
import { getActiveCompany } from '../../api/companies';
import type { LineItem } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { formatDate } from '../../lib/dates';
import { formatMoneyNumber } from '../../lib/money';
import { useCompanyImage } from '../../hooks/useCompanyImage';

interface InvoicePrintSheetProps {
  number: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  clientId: string;
  clientName: string;
  projectName?: string;
  siteName?: string;
  lineItems: LineItem[];
  subtotal: string;
  vatTotal: string;
  total: string;
  paidAmount: string;
  balanceDue: string;
  notes?: string;
  terms?: string;
}

/**
 * Print-only TRA-style tax invoice document. Rendered inside `.print-only`,
 * so it only appears when the browser prints the invoice editor page.
 */
export function InvoicePrintSheet(props: InvoicePrintSheetProps) {
  const { companyId } = useAuth();
  const logoUrl = useCompanyImage('logo');
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => getActiveCompany(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });
  const { data: client } = useQuery({
    queryKey: ['contact', props.clientId],
    queryFn: () => getContact(props.clientId),
    enabled: !!props.clientId,
  });

  if (!company) return null;

  const money = (v: string) => formatMoneyNumber(v);
  const vatRates = [...new Set(props.lineItems.map((l) => l.vatRate).filter(Boolean))];
  const vatLabel = vatRates.length === 1 && vatRates[0] ? `${vatRates[0]}% VAT` : 'VAT';
  const projectSite = [props.projectName ? `Project: ${props.projectName}` : null, props.siteName ? `Site: ${props.siteName}` : null]
    .filter(Boolean)
    .join('   ');

  return (
    <div className="print-only print-sheet-a5 text-[#0F172A]">
      {/* Header: company left, TAX INVOICE right */}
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
          <div className="text-lg font-bold">TAX INVOICE</div>
          <div className="text-xs font-semibold">No. {props.number || 'DRAFT'}</div>
          <div className="text-xs">DATE: {formatDate(props.issueDate)}</div>
          <div className="text-xs">Due: {formatDate(props.dueDate)}</div>
        </div>
      </div>

      <div className="border-t-2 border-[#0F2A43] mt-3 pt-3">
        {/* Bill To */}
        <div className="text-xs font-bold">Bill To:</div>
        <div className="text-sm font-bold mt-0.5">{props.clientName || '—'}</div>
        <div className="text-xs space-y-0.5">
          {client?.tin ? <div className="font-semibold">TIN: {client.tin}</div> : null}
          {[client?.phone, client?.email].filter(Boolean).length > 0 ? (
            <div>{[client?.phone, client?.email].filter(Boolean).join(' | ')}</div>
          ) : null}
          {projectSite ? <div>{projectSite}</div> : null}
        </div>

        {/* Items table */}
        <table className="w-full border-collapse text-xs mt-3">
          <thead>
            <tr className="border-b-2 border-[#0F2A43]">
              <th className="py-1.5 pr-2 text-left font-bold w-10">QTY</th>
              <th className="py-1.5 pr-2 text-left font-bold">PARTICULARS</th>
              <th className="py-1.5 pr-2 text-right font-bold w-24">@ {props.currency}</th>
              <th className="py-1.5 pr-2 text-right font-bold w-24">CTS.</th>
              <th className="py-1.5 pr-2 text-right font-bold w-20">{vatLabel}</th>
              <th className="py-1.5 text-right font-bold w-24">TOTAL</th>
            </tr>
          </thead>
          <tbody>
            {props.lineItems.map((l) => (
              <tr key={l.id} className="border-b border-[#E2E8F0]">
                <td className="py-1.5 pr-2 align-top">{l.qty}</td>
                <td className="py-1.5 pr-2 align-top">{l.description || l.unit || ''}</td>
                <td className="py-1.5 pr-2 text-right align-top tabular-nums">{money(l.unitPrice)}</td>
                <td className="py-1.5 pr-2 text-right align-top tabular-nums">{money(l.lineSubtotal)}</td>
                <td className="py-1.5 pr-2 text-right align-top tabular-nums">{money(l.vatAmount)}</td>
                <td className="py-1.5 text-right align-top tabular-nums">{money(l.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <div className="flex justify-end mt-3">
          <table className="text-xs">
            <tbody>
              <tr>
                <td className="pr-6 text-right font-semibold">SUB-TOTAL</td>
                <td className="text-right tabular-nums w-32">{money(props.subtotal)}</td>
              </tr>
              <tr>
                <td className="pr-6 text-right font-semibold">{vatLabel}</td>
                <td className="text-right tabular-nums">{money(props.vatTotal)}</td>
              </tr>
              <tr className="font-bold">
                <td className="pr-6 text-right pt-1">TOTAL</td>
                <td className="text-right tabular-nums pt-1">{money(props.total)}</td>
              </tr>
              <tr>
                <td className="pr-6 text-right">Amount paid</td>
                <td className="text-right tabular-nums">{money(props.paidAmount)}</td>
              </tr>
              <tr className="font-bold">
                <td className="pr-6 text-right">Balance</td>
                <td className="text-right tabular-nums">{money(props.balanceDue)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Notes / terms */}
        {props.notes || props.terms ? (
          <div className="text-xs mt-4 space-y-1">
            {props.notes ? <div>Notes: {props.notes}</div> : null}
            {props.terms ? <div>Terms: {props.terms}</div> : null}
          </div>
        ) : null}
      </div>

      {/* Company contact footer */}
      <div className="text-center text-[11px] text-[#475569] mt-6">
        {[company.name, company.phone ? `Tel: ${company.phone}` : null, company.email]
          .filter(Boolean)
          .join('  ·  ')}
      </div>
    </div>
  );
}
