-- 014_journal_drafts.sql: allow draft journal entries to be created, edited,
-- deleted, and confirmed (posted) while keeping posted/void entries immutable.
BEGIN;

DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
    FROM pg_constraint
   WHERE conrelid = 'journal_entries'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%status%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE journal_entries DROP CONSTRAINT %I', c_name);
  END IF;
END $$;

ALTER TABLE journal_entries
  ADD CONSTRAINT journal_entries_status_check
  CHECK (status IN ('draft', 'posted', 'void'));

-- Period lock applies when an entry is posted (drafts can be prepared freely,
-- and posting validates against lock_date).
CREATE OR REPLACE FUNCTION trg_journal_entry_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_lock date;
BEGIN
  IF NEW.status <> 'posted' THEN
    RETURN NEW;
  END IF;
  SELECT lock_date INTO v_lock FROM companies WHERE id = NEW.company_id;
  IF v_lock IS NOT NULL AND NEW.entry_date <= v_lock THEN
    RAISE EXCEPTION 'Books are locked up to %', v_lock USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS journal_entries_lock ON journal_entries;
CREATE TRIGGER journal_entries_lock BEFORE INSERT OR UPDATE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION trg_journal_entry_lock();

-- Balance check: skip while entry is draft, enforce whenever entry is posted.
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

DROP TRIGGER IF EXISTS journal_entries_balanced_on_post ON journal_entries;
CREATE CONSTRAINT TRIGGER journal_entries_balanced_on_post
  AFTER UPDATE OF status ON journal_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'posted')
  EXECUTE FUNCTION trg_check_entry_balanced();

-- Draft journal entries and their lines are editable and deletable;
-- posted and void entries remain strictly immutable (only status -> void allowed).
CREATE OR REPLACE FUNCTION trg_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    IF OLD.status = 'draft' THEN
      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      IF TG_OP = 'UPDATE' THEN
        IF (NEW.company_id, NEW.source_type) IS DISTINCT FROM (OLD.company_id, OLD.source_type) THEN
          RAISE EXCEPTION 'Draft journal company_id and source_type cannot be changed';
        END IF;
        RETURN NEW;
      END IF;
    END IF;
    IF TG_OP = 'UPDATE' THEN
      IF (NEW.company_id, NEW.entry_no, NEW.entry_date, NEW.source_type)
         IS DISTINCT FROM
         (OLD.company_id, OLD.entry_no, OLD.entry_date, OLD.source_type) THEN
        RAISE EXCEPTION 'Posted entries cannot be edited; post a reversal';
      END IF;
      RETURN NEW;                                -- status -> void allowed
    END IF;
    RAISE EXCEPTION 'Ledger rows are immutable (%). Post a reversal.', TG_OP;
  END IF;

  IF TG_TABLE_NAME = 'journal_lines' THEN
    SELECT status INTO v_status FROM journal_entries WHERE id = OLD.entry_id;
    IF v_status = 'draft' THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'Ledger rows are immutable (%). Post a reversal.', TG_OP;
END $$;

COMMIT;
