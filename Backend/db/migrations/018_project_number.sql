-- Auto-generated sequential project numbers (PRJ-YYYY-00001), like other documents.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS number text;

CREATE UNIQUE INDEX IF NOT EXISTS projects_company_number_key
  ON projects (company_id, number) WHERE number IS NOT NULL;

-- Backfill existing projects, oldest first per company.
DO $$
DECLARE r record; v_num text;
BEGIN
  FOR r IN
    SELECT id, company_id, created_at
      FROM projects
     WHERE number IS NULL
     ORDER BY company_id, created_at, id
  LOOP
    v_num := next_doc_number(r.company_id, 'project', 'PRJ', r.created_at::date);
    UPDATE projects SET number = v_num WHERE id = r.id;
  END LOOP;
END $$;
