import { useQuery } from '@tanstack/react-query';
import { getActiveCompany } from '../api/companies';
import { useAuth } from '../auth/AuthContext';
import { useCompanyImage } from '../hooks/useCompanyImage';

export function PrintLetterhead({ documentTitle }: { documentTitle?: string }) {
  const { companyId } = useAuth();
  const logoUrl = useCompanyImage('logo');
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => getActiveCompany(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  if (!company) return null;

  return (
    <div className="print-only border-b-2 border-[#0F2A43] pb-3 mb-5">
      <div className="flex items-start justify-between gap-6">
        <div>
          {logoUrl ? (
            <img src={logoUrl} alt="" className="h-12 w-auto object-contain mb-1" />
          ) : null}
          <div className="text-lg font-bold text-[#0F2A43]">{company.name}</div>
          <div className="text-xs text-[#64748B]">
            {company.address}, {company.city} · Tel: {company.phone} · {company.email}
          </div>
          <div className="text-xs text-[#0F172A] font-medium mt-0.5">
            TIN: {company.tin} · VRN: {company.vrn}
          </div>
        </div>
        {documentTitle && (
          <div className="text-right">
            <div className="text-base font-bold text-[#0F172A]">{documentTitle}</div>
            <div className="text-xs text-[#64748B]">Currency: {company.baseCurrency}</div>
          </div>
        )}
      </div>
    </div>
  );
}
