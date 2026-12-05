-- Per-company settings: receipt threshold, invoice terms, numbering prefixes.
BEGIN;

CREATE TABLE settings (
  company_id            uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  require_receipt_above numeric(18,2) NOT NULL DEFAULT 0
                       CHECK (require_receipt_above >= 0),
  invoice_terms         text NOT NULL DEFAULT '',
  invoice_prefix        text NOT NULL DEFAULT 'INV-',
  quotation_prefix      text NOT NULL DEFAULT 'QUO-',
  bill_prefix           text NOT NULL DEFAULT 'BILL-',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER settings_set_updated_at BEFORE UPDATE ON settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
