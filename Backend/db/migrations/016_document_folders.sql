-- Document vault folders (file-explorer style) and project-scoped attachments.
-- Folders may nest via parent_id; project_id scopes a folder tree to a project.
-- attachments.title stores a human label (e.g. contract name) separate from file_name.
BEGIN;

CREATE TABLE document_folders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  parent_id  uuid REFERENCES document_folders(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_document_folders_company ON document_folders (company_id, parent_id);
CREATE INDEX ix_document_folders_project ON document_folders (project_id) WHERE project_id IS NOT NULL;

ALTER TABLE attachments ADD COLUMN IF NOT EXISTS folder_id uuid REFERENCES document_folders(id) ON DELETE SET NULL;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS title text;
CREATE INDEX IF NOT EXISTS ix_attachments_folder ON attachments (folder_id);

ALTER TABLE attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_entity_type_check
  CHECK (entity_type IN
    ('invoice','quotation','bill','payment','expense','cash_voucher',
     'employee','journal_entry','bank_statement','company','project'));

COMMIT;
