-- Covering index for date-range report scans over a company's ledger lines.
CREATE INDEX IF NOT EXISTS ix_jl_cover
  ON journal_lines (company_id, entry_date)
  INCLUDE (entry_id, account_id, debit, credit, project_id, site_id);
