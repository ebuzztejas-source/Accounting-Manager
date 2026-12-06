-- 010_perf.sql — B13 performance pass: search trigram indexes and list hot paths.
-- Spec asked for "003_perf.sql"; 003 is already used, so this takes the next
-- sequential migration number per STANDARDS.md.

-- Global search trigram coverage (prefix + fuzzy '%'/similarity operators).
CREATE INDEX ix_contacts_tin_trgm      ON contacts USING gin (tin gin_trgm_ops);
CREATE INDEX ix_contacts_phone_trgm    ON contacts USING gin (phone gin_trgm_ops);
CREATE INDEX ix_quotations_number_trgm ON quotations USING gin (number gin_trgm_ops);
CREATE INDEX ix_bills_number_trgm      ON bills USING gin (number gin_trgm_ops);
CREATE INDEX ix_employees_name_trgm    ON employees USING gin (full_name gin_trgm_ops);
CREATE INDEX ix_employees_no_trgm      ON employees USING gin (employee_no gin_trgm_ops);
CREATE INDEX ix_projects_name_trgm     ON projects USING gin (name gin_trgm_ops);
CREATE INDEX ix_projects_code_trgm     ON projects USING gin (code gin_trgm_ops);
CREATE INDEX ix_payments_number_trgm   ON payments USING gin (number gin_trgm_ops);

-- List endpoints: covering/ordering helpers for the largest tables.
-- journal_lines is the hottest read path (ledger, trial balance, P&L).
CREATE INDEX IF NOT EXISTS ix_jl_company_date_account
  ON journal_lines (company_id, entry_date DESC, account_id)
  INCLUDE (debit, credit, contact_id, project_id, site_id, description);

-- payment_allocations lookups by invoice/bill already exist; add composite
-- for the payment list join path.
CREATE INDEX IF NOT EXISTS ix_payments_company_date
  ON payments (company_id, payment_date DESC, id DESC);
