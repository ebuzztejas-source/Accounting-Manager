-- Public cash-requirement request links: each company gets an unguessable
-- token used in /request?t=<token> URLs pinned inside WhatsApp groups.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS request_token text;

UPDATE companies SET request_token = gen_random_uuid()::text
  WHERE request_token IS NULL;

ALTER TABLE companies
  ALTER COLUMN request_token SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS companies_request_token_key
  ON companies (request_token);

-- 'link' = submitted through the public request form.
ALTER TABLE cash_requirements DROP CONSTRAINT IF EXISTS cash_requirements_source_check;
ALTER TABLE cash_requirements
  ADD CONSTRAINT cash_requirements_source_check
  CHECK (source IN ('whatsapp', 'manual', 'link'));
