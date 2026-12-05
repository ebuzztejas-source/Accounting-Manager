import type { UserRole } from '../api/types';

export type Permission =
  | 'view_data'
  | 'create_document'
  | 'edit_document'
  | 'post_document'
  | 'void_document'
  | 'approve_voucher'
  | 'pay_voucher'
  | 'edit_journal'
  | 'reverse_journal'
  | 'reconcile_bank'
  | 'manage_payroll'
  | 'approve_payroll'
  | 'mark_payroll_paid'
  | 'manage_settings'
  | 'lock_period'
  | 'manage_users'
  | 'trigger_backup';

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  owner: new Set<Permission>([
    'view_data',
    'create_document',
    'edit_document',
    'post_document',
    'void_document',
    'approve_voucher',
    'pay_voucher',
    'edit_journal',
    'reverse_journal',
    'reconcile_bank',
    'manage_payroll',
    'approve_payroll',
    'mark_payroll_paid',
    'manage_settings',
    'lock_period',
    'manage_users',
    'trigger_backup',
  ]),
  accountant: new Set<Permission>([
    'view_data',
    'create_document',
    'edit_document',
    'post_document',
    'void_document',
    'approve_voucher',
    'pay_voucher',
    'edit_journal',
    'reverse_journal',
    'reconcile_bank',
    'manage_payroll',
    'mark_payroll_paid',
    'manage_settings',
  ]),
  data_entry: new Set<Permission>([
    'view_data',
    'create_document',
    'edit_document',
  ]),
  hr_payroll: new Set<Permission>([
    'view_data',
    'manage_payroll',
  ]),
  viewer: new Set<Permission>(['view_data']),
};

export function can(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner / Director',
  accountant: 'Senior Accountant',
  data_entry: 'Data Entry Clerk',
  hr_payroll: 'HR & Payroll Officer',
  viewer: 'Read-Only Viewer',
};
