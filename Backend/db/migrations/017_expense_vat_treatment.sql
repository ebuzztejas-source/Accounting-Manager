-- VAT treatment for expenses:
--   standard        = normal-rated purchase; input VAT is claimable
--   exempt          = exempt purchase; no VAT charged (tax_amount must be 0)
--   non_creditable  = VAT charged but not claimable; VAT is absorbed into the expense cost
ALTER TABLE expenses
  ADD COLUMN vat_treatment text NOT NULL DEFAULT 'standard'
  CHECK (vat_treatment IN ('standard', 'exempt', 'non_creditable'));
