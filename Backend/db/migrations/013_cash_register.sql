-- Daily cash withdrawal register days (operational cash log, not ledger).
BEGIN;

CREATE TABLE IF NOT EXISTS cash_register_days (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  work_date   date NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, work_date)
);

CREATE INDEX IF NOT EXISTS ix_cashreg_company_date
  ON cash_register_days (company_id, work_date DESC);

COMMIT;
