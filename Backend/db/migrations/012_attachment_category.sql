-- Optional category label for company-level document vault attachments
-- (title deeds, valuation reports, tax certificates, etc.).
BEGIN;

ALTER TABLE attachments ADD COLUMN IF NOT EXISTS category text;

COMMIT;
