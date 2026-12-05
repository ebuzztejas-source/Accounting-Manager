export type CompanyRole = 'owner' | 'accountant' | 'data_entry' | 'hr_payroll' | 'viewer';

export interface AuthIdentity {
  userId: string;
  companyId?: string;
  role?: CompanyRole;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
}

export interface UserCompany {
  id: string;
  name: string;
  role: CompanyRole;
}

export interface RequestMetadata {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
}
