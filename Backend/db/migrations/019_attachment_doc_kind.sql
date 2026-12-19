-- Distinguish certificate uploads (Company Certificates page) from general
-- vault documents (Documents explorer / project files) sharing entity_type='company'.
-- Existing company documents are treated as certificates (user decision).
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS doc_kind text;

UPDATE attachments SET doc_kind = 'certificate'
 WHERE entity_type = 'company' AND doc_kind IS NULL;

ALTER TABLE attachments DROP CONSTRAINT IF EXISTS attachments_doc_kind_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_doc_kind_check
  CHECK (doc_kind IS NULL OR doc_kind IN ('certificate', 'vault'));

-- Same flag on pending uploads so the presign/confirm flow can carry it.
ALTER TABLE attachment_uploads ADD COLUMN IF NOT EXISTS doc_kind text;
