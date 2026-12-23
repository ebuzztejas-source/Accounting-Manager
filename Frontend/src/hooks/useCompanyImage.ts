import { useQuery } from '@tanstack/react-query';
import { fetchCompanyImageObjectUrl, type CompanyImageKind } from '../api/companies';
import { useAuth } from '../auth/AuthContext';

/**
 * Returns an object URL for the active company's stored logo/letterhead image,
 * or null when none is set. Cached for 5 minutes.
 */
export function useCompanyImage(kind: CompanyImageKind): string | null {
  const { companyId } = useAuth();
  const { data } = useQuery({
    queryKey: ['company-image', companyId, kind],
    queryFn: () => fetchCompanyImageObjectUrl(companyId!, kind),
    enabled: !!companyId,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return data ?? null;
}
