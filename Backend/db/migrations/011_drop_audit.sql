-- 011_drop_audit.sql — remove the audit log feature entirely: the per-table
-- audit_row() triggers, the append-only guard, and the audit_logs table.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'companies','company_users','contacts','projects','sites','accounts',
    'tax_rates','journal_entries','quotations','invoices','bills','payments',
    'expenses','cash_vouchers','attachments','bank_accounts','bank_transfers',
    'bank_reconciliations','employees','employee_pay_items','salary_advances',
    'payroll_runs','statutory_rates']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'aud_' || t, t);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS audit_row();
DROP TRIGGER IF EXISTS audit_logs_immutable ON audit_logs;
DROP FUNCTION IF EXISTS trg_audit_immutable();
DROP TABLE IF EXISTS audit_logs;
