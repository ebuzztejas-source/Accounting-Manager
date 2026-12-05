-- Daily ledger summary: pre-aggregated posted journal activity used by reports.
-- Grain: one row per (company, date, account, project, site, contact).
-- NULL dimensions are stored as the zero UUID sentinel so the PK stays simple.

CREATE TABLE ledger_daily (
  company_id uuid        NOT NULL REFERENCES companies(id),
  entry_date date        NOT NULL,
  account_id uuid        NOT NULL REFERENCES accounts(id),
  project_id uuid        NOT NULL,
  site_id    uuid        NOT NULL,
  contact_id uuid        NOT NULL,
  debit      numeric(18,2) NOT NULL DEFAULT 0,
  credit     numeric(18,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, entry_date, account_id, project_id, site_id, contact_id)
);
CREATE INDEX ix_ledger_daily_company_date ON ledger_daily (company_id, entry_date);

-- Add newly inserted journal lines (posted entries only) to the summary.
CREATE OR REPLACE FUNCTION fn_ledger_daily_add() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ledger_daily
    (company_id, entry_date, account_id, project_id, site_id, contact_id, debit, credit)
  SELECT nr.company_id, nr.entry_date, nr.account_id,
         COALESCE(nr.project_id,  '00000000-0000-0000-0000-000000000000'::uuid),
         COALESCE(nr.site_id,     '00000000-0000-0000-0000-000000000000'::uuid),
         COALESCE(nr.contact_id,  '00000000-0000-0000-0000-000000000000'::uuid),
         SUM(nr.debit), SUM(nr.credit)
    FROM new_rows nr
    JOIN journal_entries e ON e.id = nr.entry_id AND e.status = 'posted'
   GROUP BY 1, 2, 3, 4, 5, 6
  ON CONFLICT (company_id, entry_date, account_id, project_id, site_id, contact_id)
  DO UPDATE SET debit  = ledger_daily.debit  + EXCLUDED.debit,
                credit = ledger_daily.credit + EXCLUDED.credit;
  RETURN NULL;
END $$;

CREATE TRIGGER journal_lines_daily
AFTER INSERT ON journal_lines
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION fn_ledger_daily_add();

-- When an entry's posted status flips (void <-> posted), move its lines
-- in or out of the summary by the same amount.
CREATE OR REPLACE FUNCTION fn_ledger_daily_entry_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_sign numeric;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  IF (OLD.status = 'posted') = (NEW.status = 'posted') THEN
    RETURN NULL;
  END IF;
  v_sign := CASE WHEN NEW.status = 'posted' THEN 1 ELSE -1 END;
  INSERT INTO ledger_daily
    (company_id, entry_date, account_id, project_id, site_id, contact_id, debit, credit)
  SELECT l.company_id, l.entry_date, l.account_id,
         COALESCE(l.project_id,  '00000000-0000-0000-0000-000000000000'::uuid),
         COALESCE(l.site_id,     '00000000-0000-0000-0000-000000000000'::uuid),
         COALESCE(l.contact_id,  '00000000-0000-0000-0000-000000000000'::uuid),
         v_sign * SUM(l.debit), v_sign * SUM(l.credit)
    FROM journal_lines l
   WHERE l.entry_id = NEW.id
   GROUP BY 1, 2, 3, 4, 5, 6
  ON CONFLICT (company_id, entry_date, account_id, project_id, site_id, contact_id)
  DO UPDATE SET debit  = ledger_daily.debit  + EXCLUDED.debit,
                credit = ledger_daily.credit + EXCLUDED.credit;
  RETURN NULL;
END $$;

CREATE TRIGGER journal_entries_daily_status
AFTER UPDATE OF status ON journal_entries
FOR EACH ROW EXECUTE FUNCTION fn_ledger_daily_entry_status();

-- Backfill existing posted activity.
INSERT INTO ledger_daily
  (company_id, entry_date, account_id, project_id, site_id, contact_id, debit, credit)
SELECT l.company_id, l.entry_date, l.account_id,
       COALESCE(l.project_id,  '00000000-0000-0000-0000-000000000000'::uuid),
       COALESCE(l.site_id,     '00000000-0000-0000-0000-000000000000'::uuid),
       COALESCE(l.contact_id,  '00000000-0000-0000-0000-000000000000'::uuid),
       SUM(l.debit), SUM(l.credit)
  FROM journal_lines l
  JOIN journal_entries e ON e.id = l.entry_id AND e.status = 'posted'
 GROUP BY 1, 2, 3, 4, 5, 6
ON CONFLICT (company_id, entry_date, account_id, project_id, site_id, contact_id)
DO UPDATE SET debit  = ledger_daily.debit  + EXCLUDED.debit,
              credit = ledger_daily.credit + EXCLUDED.credit;

-- Report functions now read the summary (identical signatures/semantics).
CREATE OR REPLACE FUNCTION fn_period_activity(p_company uuid, p_from date, p_to date,
                                              p_project uuid DEFAULT NULL,
                                              p_site uuid DEFAULT NULL)
RETURNS TABLE (account_id uuid, code text, name text, type text,
               debit numeric, credit numeric)
LANGUAGE sql STABLE AS $$
  SELECT a.id, a.code, a.name, a.type, SUM(d.debit), SUM(d.credit)
    FROM ledger_daily d
    JOIN accounts a ON a.id = d.account_id
   WHERE d.company_id = p_company AND d.entry_date BETWEEN p_from AND p_to
     AND (p_project IS NULL OR d.project_id = p_project)
     AND (p_site IS NULL OR d.site_id = p_site)
   GROUP BY a.id, a.code, a.name, a.type
   ORDER BY a.code;
$$;

CREATE OR REPLACE FUNCTION fn_trial_balance(p_company uuid, p_as_of date,
                                            p_project uuid DEFAULT NULL)
RETURNS TABLE (account_id uuid, code text, name text, type text,
               debit numeric, credit numeric)
LANGUAGE sql STABLE AS $$
  SELECT a.id, a.code, a.name, a.type,
         GREATEST(SUM(d.debit) - SUM(d.credit), 0),
         GREATEST(SUM(d.credit) - SUM(d.debit), 0)
    FROM ledger_daily d
    JOIN accounts a ON a.id = d.account_id
   WHERE d.company_id = p_company AND d.entry_date <= p_as_of
     AND (p_project IS NULL OR d.project_id = p_project)
   GROUP BY a.id, a.code, a.name, a.type
   ORDER BY a.code;
$$;
