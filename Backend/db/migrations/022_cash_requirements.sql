-- Cash requirement register: requests submitted via WhatsApp (or manually)
-- that can be approved and converted into expenses / cash vouchers.

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id text;

CREATE TABLE cash_requirements (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES companies(id),
  requirement_no      text NOT NULL,
  amount              numeric(18,2) NOT NULL CHECK (amount > 0),
  purpose             text NOT NULL,
  project_id          uuid REFERENCES projects(id),
  site_id             uuid REFERENCES sites(id),
  requester_name      text,
  requester_phone     text,
  status              text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected', 'converted', 'cancelled')),
  source              text NOT NULL DEFAULT 'whatsapp'
                      CHECK (source IN ('whatsapp', 'manual')),
  whatsapp_message_id text,
  raw_message         text,
  rejection_reason    text,
  approved_by         uuid REFERENCES users(id),
  approved_at         timestamptz,
  created_by          uuid REFERENCES users(id),
  voucher_id          uuid REFERENCES cash_vouchers(id),
  expense_id          uuid REFERENCES expenses(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, requirement_no)
);

CREATE INDEX cash_requirements_company_status_idx
  ON cash_requirements (company_id, status, created_at DESC);
