-- B9 payroll: per-item notes and exact advance-recovery audit trail
ALTER TABLE payroll_items ADD COLUMN IF NOT EXISTS notes text;

CREATE TABLE IF NOT EXISTS payroll_advance_recoveries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id),
  payroll_run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  payroll_item_id uuid NOT NULL REFERENCES payroll_items(id) ON DELETE CASCADE,
  advance_id  uuid NOT NULL REFERENCES salary_advances(id),
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_adv_recoveries_run ON payroll_advance_recoveries (payroll_run_id);
CREATE INDEX IF NOT EXISTS ix_adv_recoveries_advance ON payroll_advance_recoveries (advance_id);
