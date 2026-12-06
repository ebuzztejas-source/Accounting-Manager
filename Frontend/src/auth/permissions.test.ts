import { describe, expect, it } from 'vitest';
import { can } from './permissions';
import type { Permission } from './permissions';

const ALL: Permission[] = [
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
  'view_audit',
  'view_reports',
  'reports.export',
];

describe('permission-based hiding', () => {
  it('viewer can only view data', () => {
    for (const p of ALL) {
      expect(can('viewer', p)).toBe(p === 'view_data');
    }
  });

  it('data_entry cannot post, void, approve payroll, or export reports', () => {
    expect(can('data_entry', 'create_document')).toBe(true);
    expect(can('data_entry', 'post_document')).toBe(false);
    expect(can('data_entry', 'void_document')).toBe(false);
    expect(can('data_entry', 'manage_payroll')).toBe(false);
    expect(can('data_entry', 'view_reports')).toBe(true);
    expect(can('data_entry', 'reports.export')).toBe(false);
  });

  it('hr_payroll manages payroll but cannot post documents or approve payroll', () => {
    expect(can('hr_payroll', 'manage_payroll')).toBe(true);
    expect(can('hr_payroll', 'post_document')).toBe(false);
    expect(can('hr_payroll', 'approve_payroll')).toBe(false);
    expect(can('hr_payroll', 'mark_payroll_paid')).toBe(false);
    expect(can('hr_payroll', 'view_audit')).toBe(true);
    expect(can('hr_payroll', 'reports.export')).toBe(true);
  });

  it('owner can do everything', () => {
    for (const p of ALL) {
      expect(can('owner', p)).toBe(true);
    }
  });
});
