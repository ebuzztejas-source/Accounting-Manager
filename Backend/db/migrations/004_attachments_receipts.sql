-- Pending direct-to-bucket uploads awaiting /attachments/confirm,
-- plus trigram indexes supporting the receipts search.
BEGIN;

CREATE TABLE attachment_uploads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  storage_key  text NOT NULL UNIQUE,
  entity_type  text NOT NULL,
  entity_id    uuid NOT NULL,
  file_name    text NOT NULL,
  mime_type    text NOT NULL,
  size_bytes   bigint NOT NULL CHECK (size_bytes > 0),
  checksum     text,
  uploaded_by  uuid REFERENCES users(id),
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_attachment_uploads_expiry ON attachment_uploads (expires_at);

CREATE INDEX ix_expenses_number_trgm   ON expenses USING gin (number gin_trgm_ops);
CREATE INDEX ix_expenses_payee_trgm    ON expenses USING gin (payee_name gin_trgm_ops);
CREATE INDEX ix_expenses_reference_trgm ON expenses USING gin (reference gin_trgm_ops);
CREATE INDEX ix_cv_number_trgm         ON cash_vouchers USING gin (voucher_no gin_trgm_ops);
CREATE INDEX ix_cv_payee_trgm          ON cash_vouchers USING gin (payee_name gin_trgm_ops);
CREATE INDEX ix_cv_purpose_trgm        ON cash_vouchers USING gin (purpose gin_trgm_ops);
CREATE INDEX ix_payments_reference_trgm ON payments USING gin (reference gin_trgm_ops);
CREATE INDEX ix_attachments_entity     ON attachments (entity_type, entity_id);

COMMIT;
