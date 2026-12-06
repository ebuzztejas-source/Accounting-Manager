-- B12 audit log, activity feed and daily backup.
-- backup_runs becomes company-scoped and records the snapshot checksum/notes
-- needed by the backups UI and the token-guarded backup report.
BEGIN;

ALTER TABLE backup_runs
  ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id),
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'scheduled'
    CHECK (kind IN ('scheduled', 'manual')),
  ADD COLUMN IF NOT EXISTS checksum text,
  ADD COLUMN IF NOT EXISTS notes text;

CREATE INDEX IF NOT EXISTS ix_backup_runs_company
  ON backup_runs (company_id, started_at DESC);
CREATE INDEX IF NOT EXISTS ix_backup_runs_started
  ON backup_runs (started_at DESC);

COMMIT;
