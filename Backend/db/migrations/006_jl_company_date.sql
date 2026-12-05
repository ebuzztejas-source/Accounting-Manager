-- Supports date-range scans over a company's ledger lines (reports, trial balance).
CREATE INDEX IF NOT EXISTS ix_jl_company_date
  ON journal_lines (company_id, entry_date);
