import type { CompanyRole } from '../modules/auth/auth.types.js';

const permissionRows = {
  view_data: ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'],
  create_document: ['owner', 'accountant', 'data_entry'],
  edit_document: ['owner', 'accountant', 'data_entry'],
  post_document: ['owner', 'accountant'],
  void_document: ['owner', 'accountant'],
  approve_voucher: ['owner', 'accountant'],
  pay_voucher: ['owner', 'accountant'],
  edit_journal: ['owner', 'accountant'],
  reverse_journal: ['owner', 'accountant'],
  reconcile_bank: ['owner', 'accountant'],
  manage_payroll: ['owner', 'accountant', 'hr_payroll'],
  approve_payroll: ['owner'],
  mark_payroll_paid: ['owner', 'accountant'],
  view_reports: ['owner', 'accountant', 'data_entry', 'hr_payroll'],
  'reports.export': ['owner', 'accountant', 'hr_payroll'],
  manage_settings: ['owner', 'accountant'],
  lock_period: ['owner'],
  manage_users: ['owner'],
  trigger_backup: ['owner'],
  view_audit: ['owner', 'accountant', 'hr_payroll'],
} as const satisfies Record<string, readonly CompanyRole[]>;

export type Permission = keyof typeof permissionRows;

export const PERMISSIONS: Record<Permission, readonly CompanyRole[]> = permissionRows;

export function hasPermission(role: CompanyRole, permission: Permission): boolean {
  return PERMISSIONS[permission].includes(role);
}
