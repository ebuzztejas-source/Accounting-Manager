-- Partition document folders by vault section: 'vault' (Documents explorer,
-- project files) vs 'certificate' (Company Certificates page). Existing
-- folders belong to the vault.
ALTER TABLE document_folders
  ADD COLUMN IF NOT EXISTS doc_kind text NOT NULL DEFAULT 'vault';

ALTER TABLE document_folders DROP CONSTRAINT IF EXISTS document_folders_doc_kind_check;
ALTER TABLE document_folders ADD CONSTRAINT document_folders_doc_kind_check
  CHECK (doc_kind IN ('vault', 'certificate'));
