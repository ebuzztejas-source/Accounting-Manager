-- 015_fix_journal_balance_trigger.sql: avoid referencing NEW.entry_id when
-- trg_check_entry_balanced() fires on journal_entries.
BEGIN;

CREATE OR REPLACE FUNCTION trg_check_entry_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid;
  v_status text;
  v_d numeric;
  v_c numeric;
  v_count int;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry_id := NEW.id;
  ELSE
    v_entry_id := NEW.entry_id;
  END IF;
  SELECT status INTO v_status FROM journal_entries WHERE id = v_entry_id;
  IF v_status IS NULL OR v_status = 'draft' THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0), COUNT(*)
    INTO v_d, v_c, v_count
    FROM journal_lines WHERE entry_id = v_entry_id;
  IF v_count < 2 OR v_d <> v_c THEN
    RAISE EXCEPTION 'Journal entry % not balanced (debit %, credit %)',
      v_entry_id, v_d, v_c USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

COMMIT;
