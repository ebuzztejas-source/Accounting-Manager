-- =====================================================================
-- TAS ACCOUNTING  |  PostgreSQL 15+ (Supabase compatible)
-- Run once, in order. Money = NUMERIC(18,2). Every business table has
-- company_id so one login can hold many companies.
-- =====================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- fast "contains" search
CREATE EXTENSION IF NOT EXISTS citext;    -- case-insensitive email

-- ---------- helpers -------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ---------- 1. TENANCY, USERS, ROLES --------------------------------
CREATE TABLE companies (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    text NOT NULL,
  legal_name              text,
  tin                     text,
  vrn                     text,                       -- VAT registration no.
  address                 text,
  city                    text,
  country                 text NOT NULL DEFAULT 'Tanzania',
  phone                   text,
  email                   text,
  logo_key                text,                       -- storage key
  letterhead_key          text,                       -- storage key
  base_currency           char(3) NOT NULL DEFAULT 'TZS',
  default_vat_rate        numeric(5,2) NOT NULL DEFAULT 18.00,
  fiscal_year_start_month smallint NOT NULL DEFAULT 1
                          CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  lock_date               date,                       -- no postings on/before
  is_active               boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  full_name      text NOT NULL,
  phone          text,
  is_active      boolean NOT NULL DEFAULT true,
  is_super_admin boolean NOT NULL DEFAULT false,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text,
  ip         inet,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE company_users (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN
             ('owner','accountant','data_entry','hr_payroll','viewer')),
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id)
);

-- ---------- 2. MASTER DATA ------------------------------------------
CREATE TABLE contacts (                         -- clients + suppliers
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES companies(id),
  type               text NOT NULL CHECK (type IN ('client','supplier','both')),
  name               text NOT NULL,
  tin                text,
  vrn                text,
  contact_person     text,
  phone              text,
  email              text,
  address            text,
  payment_terms_days int NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  notes              text,
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id),
  code          text NOT NULL,
  name          text NOT NULL,
  client_id     uuid REFERENCES contacts(id),
  status        text NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','on_hold','completed','cancelled')),
  start_date    date,
  end_date      date,
  budget_amount numeric(18,2),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);

CREATE TABLE sites (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  name       text NOT NULL,
  location   text,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE accounts (                          -- chart of accounts
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id),
  code        text NOT NULL,
  name        text NOT NULL,
  type        text NOT NULL CHECK (type IN
              ('asset','liability','equity','income','expense')),
  subtype     text,                              -- cash, bank, receivable...
  parent_id   uuid REFERENCES accounts(id),
  system_key  text,                              -- AR, AP, VAT_OUTPUT ...
  is_system   boolean NOT NULL DEFAULT false,
  is_active   boolean NOT NULL DEFAULT true,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);
CREATE UNIQUE INDEX uq_accounts_system_key
  ON accounts (company_id, system_key) WHERE system_key IS NOT NULL;

CREATE TABLE tax_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name       text NOT NULL,
  rate       numeric(5,2) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  is_default boolean NOT NULL DEFAULT false,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

CREATE TABLE document_sequences (                -- INV-2026-00001
  company_id uuid NOT NULL REFERENCES companies(id),
  doc_type   text NOT NULL,
  year       int  NOT NULL,
  last_no    int  NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, doc_type, year)
);

CREATE OR REPLACE FUNCTION next_doc_number(
  p_company uuid, p_type text, p_prefix text, p_date date
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_year int := EXTRACT(YEAR FROM p_date)::int; v_no int;
BEGIN
  INSERT INTO document_sequences (company_id, doc_type, year, last_no)
  VALUES (p_company, p_type, v_year, 1)
  ON CONFLICT (company_id, doc_type, year)
  DO UPDATE SET last_no = document_sequences.last_no + 1
  RETURNING last_no INTO v_no;                   -- row lock = no duplicates
  RETURN p_prefix || '-' || v_year || '-' || lpad(v_no::text, 5, '0');
END $$;

-- ---------- 3. GENERAL LEDGER (double entry, append-only) -----------
CREATE TABLE journal_entries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES companies(id),
  entry_no          text NOT NULL,
  entry_date        date NOT NULL,
  memo              text,
  source_type       text NOT NULL CHECK (source_type IN
    ('manual','invoice','bill','payment','expense','transfer',
     'payroll','opening','reversal','bank_adjustment')),
  source_id         uuid,
  project_id        uuid REFERENCES projects(id),
  site_id           uuid REFERENCES sites(id),
  status            text NOT NULL DEFAULT 'posted'
                    CHECK (status IN ('posted','void')),
  reverses_entry_id uuid REFERENCES journal_entries(id),
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, entry_no)
);

CREATE TABLE journal_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    uuid NOT NULL REFERENCES journal_entries(id),
  company_id  uuid,                              -- copied by trigger
  entry_date  date,                              -- copied by trigger
  account_id  uuid NOT NULL REFERENCES accounts(id),
  contact_id  uuid REFERENCES contacts(id),
  project_id  uuid REFERENCES projects(id),
  site_id     uuid REFERENCES sites(id),
  description text,
  debit       numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit  >= 0),
  credit      numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit = 0) <> (credit = 0))            -- exactly one side filled
);

-- copy company/date, check account belongs to same company, check lock
CREATE OR REPLACE FUNCTION trg_journal_line_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_company uuid; v_date date;
BEGIN
  SELECT company_id, entry_date INTO v_company, v_date
    FROM journal_entries WHERE id = NEW.entry_id;
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Journal entry % not found', NEW.entry_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts
                  WHERE id = NEW.account_id AND company_id = v_company) THEN
    RAISE EXCEPTION 'Account % does not belong to company %',
      NEW.account_id, v_company USING ERRCODE = '23514';
  END IF;
  NEW.company_id := v_company;
  NEW.entry_date := v_date;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_lines_bi BEFORE INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION trg_journal_line_before_insert();

-- period lock
CREATE OR REPLACE FUNCTION trg_journal_entry_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_lock date;
BEGIN
  SELECT lock_date INTO v_lock FROM companies WHERE id = NEW.company_id;
  IF v_lock IS NOT NULL AND NEW.entry_date <= v_lock THEN
    RAISE EXCEPTION 'Books are locked up to %', v_lock USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_entries_lock BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION trg_journal_entry_lock();

-- debits must equal credits, checked at COMMIT
CREATE OR REPLACE FUNCTION trg_check_entry_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_d numeric; v_c numeric;
BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0)
    INTO v_d, v_c FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF v_d <> v_c THEN
    RAISE EXCEPTION 'Journal entry % not balanced (debit %, credit %)',
      NEW.entry_id, v_d, v_c USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION trg_check_entry_balanced();

-- ledger is immutable: fix mistakes with a reversing entry
CREATE OR REPLACE FUNCTION trg_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' AND TG_OP = 'UPDATE' THEN
    IF (NEW.company_id, NEW.entry_no, NEW.entry_date, NEW.source_type)
       IS DISTINCT FROM
       (OLD.company_id, OLD.entry_no, OLD.entry_date, OLD.source_type) THEN
      RAISE EXCEPTION 'Posted entries cannot be edited; post a reversal';
    END IF;
    RETURN NEW;                                  -- status -> void allowed
  END IF;
  RAISE EXCEPTION 'Ledger rows are immutable (%). Post a reversal.', TG_OP;
END $$;
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION trg_ledger_immutable();
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION trg_ledger_immutable();

-- ---------- 4. SALES -------------------------------------------------
CREATE TABLE quotations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id),
  number               text NOT NULL,
  contact_id           uuid NOT NULL REFERENCES contacts(id),
  project_id           uuid REFERENCES projects(id),
  site_id              uuid REFERENCES sites(id),
  issue_date           date NOT NULL,
  valid_until          date,
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN
                       ('draft','sent','accepted','rejected','expired','converted')),
  currency             char(3) NOT NULL DEFAULT 'TZS',
  exchange_rate        numeric(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  subtotal             numeric(18,2) NOT NULL DEFAULT 0,
  tax_total            numeric(18,2) NOT NULL DEFAULT 0,
  total                numeric(18,2) NOT NULL DEFAULT 0,
  notes                text,
  terms                text,
  converted_invoice_id uuid,
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number)
);

CREATE TABLE quotation_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id  uuid NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES companies(id),
  line_no       int NOT NULL,
  description   text NOT NULL,
  quantity      numeric(18,4) NOT NULL CHECK (quantity > 0),
  unit          text,
  unit_price    numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate      numeric(5,2) NOT NULL DEFAULT 18,
  line_subtotal numeric(18,2) NOT NULL,
  line_tax      numeric(18,2) NOT NULL,
  line_total    numeric(18,2) NOT NULL,
  UNIQUE (quotation_id, line_no)
);

CREATE TABLE invoices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  number           text NOT NULL,
  contact_id       uuid NOT NULL REFERENCES contacts(id),
  project_id       uuid REFERENCES projects(id),
  site_id          uuid REFERENCES sites(id),
  quotation_id     uuid REFERENCES quotations(id),
  issue_date       date NOT NULL,
  due_date         date NOT NULL,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN
                   ('draft','posted','partially_paid','paid','void')),
  currency         char(3) NOT NULL DEFAULT 'TZS',
  exchange_rate    numeric(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  subtotal         numeric(18,2) NOT NULL DEFAULT 0,
  tax_total        numeric(18,2) NOT NULL DEFAULT 0,
  total            numeric(18,2) NOT NULL DEFAULT 0,
  amount_paid      numeric(18,2) NOT NULL DEFAULT 0,
  notes            text,
  terms            text,
  journal_entry_id uuid REFERENCES journal_entries(id),
  tra_receipt_no   text,                          -- reserved for later VFD
  void_reason      text,
  voided_at        timestamptz,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number),
  CHECK (amount_paid >= 0 AND amount_paid <= total),
  CHECK (due_date >= issue_date)
);
ALTER TABLE quotations ADD CONSTRAINT fk_quotation_invoice
  FOREIGN KEY (converted_invoice_id) REFERENCES invoices(id);

CREATE TABLE invoice_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id        uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  company_id        uuid NOT NULL REFERENCES companies(id),
  line_no           int NOT NULL,
  description       text NOT NULL,
  quantity          numeric(18,4) NOT NULL CHECK (quantity > 0),
  unit              text,
  unit_price        numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate          numeric(5,2) NOT NULL DEFAULT 18,
  line_subtotal     numeric(18,2) NOT NULL,
  line_tax          numeric(18,2) NOT NULL,
  line_total        numeric(18,2) NOT NULL,
  income_account_id uuid REFERENCES accounts(id),
  UNIQUE (invoice_id, line_no)
);

-- ---------- 5. PURCHASES --------------------------------------------
CREATE TABLE bills (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  number           text NOT NULL,
  supplier_bill_no text,
  contact_id       uuid NOT NULL REFERENCES contacts(id),
  project_id       uuid REFERENCES projects(id),
  site_id          uuid REFERENCES sites(id),
  bill_date        date NOT NULL,
  due_date         date NOT NULL,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN
                   ('draft','posted','partially_paid','paid','void')),
  currency         char(3) NOT NULL DEFAULT 'TZS',
  exchange_rate    numeric(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  subtotal         numeric(18,2) NOT NULL DEFAULT 0,
  tax_total        numeric(18,2) NOT NULL DEFAULT 0,
  total            numeric(18,2) NOT NULL DEFAULT 0,
  amount_paid      numeric(18,2) NOT NULL DEFAULT 0,
  notes            text,
  journal_entry_id uuid REFERENCES journal_entries(id),
  void_reason      text,
  voided_at        timestamptz,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number),
  CHECK (amount_paid >= 0 AND amount_paid <= total),
  CHECK (due_date >= bill_date)
);

CREATE TABLE bill_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id            uuid NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  company_id         uuid NOT NULL REFERENCES companies(id),
  line_no            int NOT NULL,
  description        text NOT NULL,
  quantity           numeric(18,4) NOT NULL CHECK (quantity > 0),
  unit               text,
  unit_price         numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate           numeric(5,2) NOT NULL DEFAULT 18,
  line_subtotal      numeric(18,2) NOT NULL,
  line_tax           numeric(18,2) NOT NULL,
  line_total         numeric(18,2) NOT NULL,
  expense_account_id uuid REFERENCES accounts(id),
  UNIQUE (bill_id, line_no)
);

-- ---------- 6. PAYMENTS (received and paid) -------------------------
CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  number           text NOT NULL,
  direction        text NOT NULL CHECK (direction IN ('received','paid')),
  contact_id       uuid NOT NULL REFERENCES contacts(id),
  account_id       uuid NOT NULL REFERENCES accounts(id),  -- bank or cash
  payment_date     date NOT NULL,
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  method           text NOT NULL DEFAULT 'bank' CHECK (method IN
                   ('cash','bank','mobile_money','cheque')),
  reference        text,
  notes            text,
  status           text NOT NULL DEFAULT 'posted'
                   CHECK (status IN ('posted','void')),
  journal_entry_id uuid REFERENCES journal_entries(id),
  void_reason      text,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number)
);

CREATE TABLE payment_allocations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES invoices(id),
  bill_id    uuid REFERENCES bills(id),
  amount     numeric(18,2) NOT NULL CHECK (amount > 0),
  CHECK ((invoice_id IS NOT NULL)::int + (bill_id IS NOT NULL)::int = 1)
);

-- ---------- 7. EXPENSES, CASH VOUCHERS, RECEIPTS --------------------
CREATE TABLE expenses (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id),
  number               text NOT NULL,
  expense_date         date NOT NULL,
  payee_contact_id     uuid REFERENCES contacts(id),
  payee_name           text,
  expense_account_id   uuid NOT NULL REFERENCES accounts(id),
  paid_from_account_id uuid NOT NULL REFERENCES accounts(id),
  project_id           uuid REFERENCES projects(id),
  site_id              uuid REFERENCES sites(id),
  amount               numeric(18,2) NOT NULL CHECK (amount > 0),  -- before VAT
  tax_amount           numeric(18,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total                numeric(18,2) NOT NULL CHECK (total > 0),
  method               text NOT NULL DEFAULT 'cash' CHECK (method IN
                       ('cash','bank','mobile_money','cheque')),
  reference            text,
  description          text,
  status               text NOT NULL DEFAULT 'posted'
                       CHECK (status IN ('draft','posted','void')),
  journal_entry_id     uuid REFERENCES journal_entries(id),
  void_reason          text,
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number),
  CHECK (total = amount + tax_amount)
);

CREATE TABLE cash_vouchers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id),
  voucher_no   text NOT NULL,
  voucher_date date NOT NULL,
  payee_name   text NOT NULL,
  purpose      text NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  project_id   uuid REFERENCES projects(id),
  site_id      uuid REFERENCES sites(id),
  status       text NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','approved','paid','void')),
  approved_by  uuid REFERENCES users(id),
  approved_at  timestamptz,
  expense_id   uuid REFERENCES expenses(id),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, voucher_no)
);

CREATE TABLE attachments (                       -- receipts, bills, proofs
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id),
  entity_type  text NOT NULL CHECK (entity_type IN
    ('invoice','quotation','bill','payment','expense','cash_voucher',
     'employee','journal_entry','bank_statement','company')),
  entity_id    uuid NOT NULL,
  storage_key  text NOT NULL UNIQUE,
  file_name    text NOT NULL,
  mime_type    text NOT NULL,
  size_bytes   bigint NOT NULL CHECK (size_bytes > 0),
  checksum     text,
  uploaded_by  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------- 8. BANKING AND RECONCILIATION ---------------------------
CREATE TABLE bank_accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES companies(id),
  account_id     uuid NOT NULL REFERENCES accounts(id),   -- ledger account
  bank_name      text NOT NULL,
  account_name   text NOT NULL,
  account_number text,
  currency       char(3) NOT NULL DEFAULT 'TZS',
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, account_id)
);

CREATE TABLE bank_transfers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  number           text NOT NULL,
  transfer_date    date NOT NULL,
  from_account_id  uuid NOT NULL REFERENCES accounts(id),
  to_account_id    uuid NOT NULL REFERENCES accounts(id),
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  fee_amount       numeric(18,2) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  reference        text,
  journal_entry_id uuid REFERENCES journal_entries(id),
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number),
  CHECK (from_account_id <> to_account_id)
);

CREATE TABLE bank_statements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id),
  bank_account_id uuid NOT NULL REFERENCES bank_accounts(id),
  period_start    date NOT NULL,
  period_end      date NOT NULL,
  opening_balance numeric(18,2) NOT NULL,
  closing_balance numeric(18,2) NOT NULL,
  source_file_key text,
  imported_by     uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);

CREATE TABLE bank_statement_lines (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              uuid NOT NULL REFERENCES companies(id),
  statement_id            uuid NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE,
  bank_account_id         uuid NOT NULL REFERENCES bank_accounts(id),
  txn_date                date NOT NULL,
  description             text,
  reference               text,
  amount                  numeric(18,2) NOT NULL,   -- + money in, - money out
  status                  text NOT NULL DEFAULT 'unmatched'
                          CHECK (status IN ('unmatched','matched','ignored')),
  matched_journal_line_id uuid REFERENCES journal_lines(id),
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_reconciliations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES companies(id),
  bank_account_id   uuid NOT NULL REFERENCES bank_accounts(id),
  statement_id      uuid REFERENCES bank_statements(id),
  as_of_date        date NOT NULL,
  statement_balance numeric(18,2) NOT NULL,
  book_balance      numeric(18,2) NOT NULL DEFAULT 0,
  difference        numeric(18,2) NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'in_progress'
                    CHECK (status IN ('in_progress','completed')),
  completed_by      uuid REFERENCES users(id),
  completed_at      timestamptz,
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_reconciliation_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL REFERENCES bank_reconciliations(id) ON DELETE CASCADE,
  company_id        uuid NOT NULL REFERENCES companies(id),
  journal_line_id   uuid NOT NULL REFERENCES journal_lines(id),
  statement_line_id uuid REFERENCES bank_statement_lines(id),
  UNIQUE (journal_line_id)                        -- reconcile a line once
);

-- ---------- 9. PAYROLL ----------------------------------------------
CREATE TABLE employees (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  employee_no      text NOT NULL,
  full_name        text NOT NULL,
  phone            text,
  email            text,
  nida_no          text,
  tin              text,
  nssf_no          text,
  job_title        text,
  department       text,
  employment_type  text NOT NULL DEFAULT 'permanent' CHECK (employment_type IN
                   ('permanent','contract','casual')),
  hire_date        date,
  termination_date date,
  basic_salary     numeric(18,2) NOT NULL DEFAULT 0 CHECK (basic_salary >= 0),
  bank_name        text,
  bank_account     text,
  project_id       uuid REFERENCES projects(id),
  site_id          uuid REFERENCES sites(id),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, employee_no)
);

CREATE TABLE employee_pay_items (               -- recurring allowances/deductions
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('allowance','deduction')),
  amount      numeric(18,2) NOT NULL CHECK (amount >= 0),
  is_taxable  boolean NOT NULL DEFAULT true,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE salary_advances (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id),
  employee_id          uuid NOT NULL REFERENCES employees(id),
  advance_date         date NOT NULL,
  amount               numeric(18,2) NOT NULL CHECK (amount > 0),
  recovered            numeric(18,2) NOT NULL DEFAULT 0,
  monthly_recovery     numeric(18,2) NOT NULL CHECK (monthly_recovery > 0),
  status               text NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open','recovered','cancelled')),
  paid_from_account_id uuid REFERENCES accounts(id),
  journal_entry_id     uuid REFERENCES journal_entries(id),
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (recovered >= 0 AND recovered <= amount)
);

CREATE TABLE statutory_rates (                  -- PAYE bands, NSSF, SDL, WCF
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid REFERENCES companies(id),   -- NULL = default for all
  code           text NOT NULL,                   -- PAYE, NSSF, SDL, WCF
  effective_from date NOT NULL,
  config         jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_statutory_rates ON statutory_rates
  (COALESCE(company_id,'00000000-0000-0000-0000-000000000000'::uuid),
   code, effective_from);

CREATE TABLE payroll_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES companies(id),
  number              text NOT NULL,
  period_year         int NOT NULL,
  period_month        int NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  pay_date            date NOT NULL,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN
                      ('draft','approved','paid','void')),
  gross_total         numeric(18,2) NOT NULL DEFAULT 0,
  paye_total          numeric(18,2) NOT NULL DEFAULT 0,
  nssf_employee_total numeric(18,2) NOT NULL DEFAULT 0,
  nssf_employer_total numeric(18,2) NOT NULL DEFAULT 0,
  sdl_total           numeric(18,2) NOT NULL DEFAULT 0,
  wcf_total           numeric(18,2) NOT NULL DEFAULT 0,
  advance_recovered   numeric(18,2) NOT NULL DEFAULT 0,
  net_total           numeric(18,2) NOT NULL DEFAULT 0,
  journal_entry_id    uuid REFERENCES journal_entries(id),
  approved_by         uuid REFERENCES users(id),
  approved_at         timestamptz,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number),
  UNIQUE (company_id, period_year, period_month)
);

CREATE TABLE payroll_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id   uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  company_id       uuid NOT NULL REFERENCES companies(id),
  employee_id      uuid NOT NULL REFERENCES employees(id),
  basic            numeric(18,2) NOT NULL DEFAULT 0,
  allowances       numeric(18,2) NOT NULL DEFAULT 0,
  overtime         numeric(18,2) NOT NULL DEFAULT 0,
  gross            numeric(18,2) NOT NULL DEFAULT 0,
  nssf_employee    numeric(18,2) NOT NULL DEFAULT 0,
  taxable_income   numeric(18,2) NOT NULL DEFAULT 0,
  paye             numeric(18,2) NOT NULL DEFAULT 0,
  other_deductions numeric(18,2) NOT NULL DEFAULT 0,
  advance_recovery numeric(18,2) NOT NULL DEFAULT 0,
  net_pay          numeric(18,2) NOT NULL DEFAULT 0,
  nssf_employer    numeric(18,2) NOT NULL DEFAULT 0,
  sdl              numeric(18,2) NOT NULL DEFAULT 0,
  wcf              numeric(18,2) NOT NULL DEFAULT 0,
  project_id       uuid REFERENCES projects(id),
  site_id          uuid REFERENCES sites(id),
  UNIQUE (payroll_run_id, employee_id)
);

-- ---------- 10. AUDIT, JOBS, BACKUPS --------------------------------
CREATE TABLE audit_logs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id  uuid,
  user_id     uuid,
  action      text NOT NULL,           -- insert/update/delete/login/export...
  entity_type text NOT NULL,
  entity_id   uuid,
  old_values  jsonb,
  new_values  jsonb,
  ip          inet,
  user_agent  text,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (                      -- async exports, backups, imports
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid REFERENCES companies(id),
  type        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN
              ('queued','running','done','failed')),
  result_key  text,
  error       text,
  attempts    int NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  finished_at timestamptz
);

CREATE TABLE backup_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL DEFAULT 'running'
              CHECK (status IN ('running','success','failed')),
  file_key    text,
  size_bytes  bigint,
  error       text
);

CREATE TABLE idempotency_keys (          -- stops double-click double posting
  company_id   uuid NOT NULL,
  key          text NOT NULL,
  request_hash text NOT NULL,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, key)
);

-- audit logs are append-only
CREATE OR REPLACE FUNCTION trg_audit_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION trg_audit_immutable();

-- generic audit trigger. Backend runs, per transaction:
--   SELECT set_config('app.user_id', $1, true), set_config('app.request_id', $2, true)
CREATE OR REPLACE FUNCTION audit_row() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_user uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
  v_req  text := NULLIF(current_setting('app.request_id', true), '');
  v_old jsonb; v_new jsonb; v_id uuid; v_company uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN v_new := to_jsonb(NEW); v_id := NEW.id;
  ELSIF TG_OP = 'UPDATE' THEN v_old := to_jsonb(OLD); v_new := to_jsonb(NEW); v_id := NEW.id;
  ELSE v_old := to_jsonb(OLD); v_id := OLD.id; END IF;
  IF TG_TABLE_NAME = 'companies' THEN v_company := v_id;
  ELSE v_company := NULLIF(COALESCE(v_new, v_old) ->> 'company_id', '')::uuid; END IF;
  INSERT INTO audit_logs (company_id, user_id, action, entity_type, entity_id,
                          old_values, new_values, request_id)
  VALUES (v_company, v_user, lower(TG_OP), TG_TABLE_NAME, v_id, v_old, v_new, v_req);
  RETURN NULL;
END $$;

-- attach audit + updated_at triggers to the right tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'companies','company_users','contacts','projects','sites','accounts',
    'tax_rates','journal_entries','quotations','invoices','bills','payments',
    'expenses','cash_vouchers','attachments','bank_accounts','bank_transfers',
    'bank_reconciliations','employees','employee_pay_items','salary_advances',
    'payroll_runs','statutory_rates']
  LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION audit_row()', 'aud_' || t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY[
    'companies','users','company_users','contacts','projects','sites','accounts',
    'tax_rates','quotations','invoices','bills','payments','expenses',
    'cash_vouchers','bank_accounts','employees','employee_pay_items',
    'salary_advances','payroll_runs']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION set_updated_at()', 'upd_' || t, t);
  END LOOP;
END $$;

-- ---------- 11. INDEXES (speed) -------------------------------------
CREATE INDEX ix_company_users_user    ON company_users (user_id);
CREATE INDEX ix_refresh_user          ON refresh_tokens (user_id);
CREATE INDEX ix_contacts_company      ON contacts (company_id, type, is_active);
CREATE INDEX ix_contacts_name_trgm    ON contacts USING gin (name gin_trgm_ops);
CREATE INDEX ix_projects_company      ON projects (company_id, status);
CREATE INDEX ix_sites_project         ON sites (project_id);
CREATE INDEX ix_accounts_company_type ON accounts (company_id, type);

CREATE INDEX ix_jl_company_account_date ON journal_lines (company_id, account_id, entry_date);
CREATE INDEX ix_jl_entry                ON journal_lines (entry_id);
CREATE INDEX ix_jl_contact              ON journal_lines (company_id, contact_id, entry_date)
  WHERE contact_id IS NOT NULL;
CREATE INDEX ix_jl_project_site         ON journal_lines (company_id, project_id, site_id, entry_date)
  WHERE project_id IS NOT NULL;
CREATE INDEX ix_je_company_date         ON journal_entries (company_id, entry_date DESC);
CREATE INDEX ix_je_source               ON journal_entries (source_type, source_id);

CREATE INDEX ix_quotations_list ON quotations (company_id, issue_date DESC, id DESC);
CREATE INDEX ix_quotations_contact ON quotations (contact_id);
CREATE INDEX ix_invoices_list   ON invoices (company_id, issue_date DESC, id DESC);
CREATE INDEX ix_invoices_open   ON invoices (company_id, due_date)
  WHERE status IN ('posted','partially_paid');
CREATE INDEX ix_invoices_contact ON invoices (company_id, contact_id);
CREATE INDEX ix_invoices_number_trgm ON invoices USING gin (number gin_trgm_ops);
CREATE INDEX ix_bills_list      ON bills (company_id, bill_date DESC, id DESC);
CREATE INDEX ix_bills_open      ON bills (company_id, due_date)
  WHERE status IN ('posted','partially_paid');
CREATE INDEX ix_bills_contact   ON bills (company_id, contact_id);
CREATE INDEX ix_bills_supplier_no_trgm ON bills USING gin (supplier_bill_no gin_trgm_ops);
CREATE INDEX ix_payments_list   ON payments (company_id, payment_date DESC, id DESC);
CREATE INDEX ix_alloc_payment   ON payment_allocations (payment_id);
CREATE INDEX ix_alloc_invoice   ON payment_allocations (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX ix_alloc_bill      ON payment_allocations (bill_id)    WHERE bill_id IS NOT NULL;
CREATE INDEX ix_expenses_list   ON expenses (company_id, expense_date DESC, id DESC);
CREATE INDEX ix_expenses_proj   ON expenses (company_id, project_id, site_id);
CREATE INDEX ix_vouchers_list   ON cash_vouchers (company_id, voucher_date DESC);
CREATE INDEX ix_attach_entity   ON attachments (company_id, entity_type, entity_id);
CREATE INDEX ix_attach_created  ON attachments (company_id, created_at DESC);
CREATE INDEX ix_bsl_account     ON bank_statement_lines (bank_account_id, txn_date, status);
CREATE INDEX ix_recon_account   ON bank_reconciliations (company_id, bank_account_id, as_of_date DESC);
CREATE INDEX ix_employees_co    ON employees (company_id, is_active);
CREATE INDEX ix_payroll_items_run ON payroll_items (payroll_run_id);
CREATE INDEX ix_advances_emp    ON salary_advances (employee_id, status);
CREATE INDEX ix_audit_company   ON audit_logs (company_id, created_at DESC);
CREATE INDEX ix_audit_entity    ON audit_logs (entity_type, entity_id);
CREATE INDEX ix_audit_user      ON audit_logs (user_id, created_at DESC);
CREATE INDEX ix_audit_time_brin ON audit_logs USING brin (created_at);
CREATE INDEX ix_jobs_queue      ON jobs (status, created_at) WHERE status IN ('queued','running');

-- ---------- 12. DEFAULT CHART OF ACCOUNTS (auto for new company) ----
CREATE OR REPLACE FUNCTION fn_seed_company_defaults(p_company uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO accounts (company_id, code, name, type, subtype, system_key, is_system) VALUES
   (p_company,'1010','Cash on Hand','asset','cash','CASH',true),
   (p_company,'1020','Main Bank Account','asset','bank',NULL,false),
   (p_company,'1100','Accounts Receivable','asset','receivable','AR',true),
   (p_company,'1150','Staff Advances','asset','other','STAFF_ADVANCES',true),
   (p_company,'1200','VAT Input (Recoverable)','asset','tax','VAT_INPUT',true),
   (p_company,'1500','Equipment and Vehicles','asset','fixed_asset',NULL,false),
   (p_company,'2000','Accounts Payable','liability','payable','AP',true),
   (p_company,'2100','VAT Output (Payable)','liability','tax','VAT_OUTPUT',true),
   (p_company,'2200','Salaries Payable','liability','payroll','SALARY_PAYABLE',true),
   (p_company,'2210','PAYE Payable','liability','payroll','PAYE_PAYABLE',true),
   (p_company,'2220','NSSF Payable','liability','payroll','NSSF_PAYABLE',true),
   (p_company,'2230','SDL Payable','liability','payroll','SDL_PAYABLE',true),
   (p_company,'2240','WCF Payable','liability','payroll','WCF_PAYABLE',true),
   (p_company,'2250','Other Payroll Deductions','liability','payroll','OTHER_DEDUCTIONS',true),
   (p_company,'2300','Loans','liability','loan',NULL,false),
   (p_company,'3000','Owner Capital','equity','capital',NULL,false),
   (p_company,'3100','Retained Earnings','equity','retained','RETAINED_EARNINGS',true),
   (p_company,'3900','Opening Balance Equity','equity','opening','OPENING_EQUITY',true),
   (p_company,'4000','Sales Revenue','income','sales','SALES',true),
   (p_company,'4100','Other Income','income','other',NULL,false),
   (p_company,'5000','Materials and Supplies','expense','cost','MATERIALS',false),
   (p_company,'5100','Subcontractors and Labour','expense','cost',NULL,false),
   (p_company,'5200','Site Expenses','expense','cost',NULL,false),
   (p_company,'6000','Salaries and Wages','expense','payroll','SALARY_EXPENSE',true),
   (p_company,'6010','Employer NSSF','expense','payroll','NSSF_EXPENSE',true),
   (p_company,'6020','SDL Expense','expense','payroll','SDL_EXPENSE',true),
   (p_company,'6030','WCF Expense','expense','payroll','WCF_EXPENSE',true),
   (p_company,'6100','Rent','expense','overhead',NULL,false),
   (p_company,'6110','Utilities','expense','overhead',NULL,false),
   (p_company,'6120','Transport and Fuel','expense','overhead',NULL,false),
   (p_company,'6130','Office Expenses','expense','overhead',NULL,false),
   (p_company,'6140','Bank Charges','expense','overhead','BANK_CHARGES',true),
   (p_company,'6150','Repairs and Maintenance','expense','overhead',NULL,false),
   (p_company,'6900','Uncategorised Expense','expense','other','UNCATEGORISED',true);

  INSERT INTO tax_rates (company_id, name, rate, is_default) VALUES
   (p_company,'VAT 18%',18,true),
   (p_company,'Zero-rated',0,false),
   (p_company,'Exempt',0,false);

  INSERT INTO bank_accounts (company_id, account_id, bank_name, account_name)
  SELECT p_company, id, 'Set bank name', name FROM accounts
   WHERE company_id = p_company AND code = '1020';
END $$;

CREATE OR REPLACE FUNCTION trg_company_seed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN PERFORM fn_seed_company_defaults(NEW.id); RETURN NULL; END $$;
CREATE TRIGGER companies_seed AFTER INSERT ON companies
  FOR EACH ROW EXECUTE FUNCTION trg_company_seed();

-- ILLUSTRATIVE statutory rates. VERIFY with TRA / NSSF / WCF before first payroll.
INSERT INTO statutory_rates (company_id, code, effective_from, config) VALUES
 (NULL,'PAYE','2022-07-01','{"bands":[
   {"over":0,"rate":0,"base":0},{"over":270000,"rate":0.08,"base":0},
   {"over":520000,"rate":0.20,"base":20000},{"over":760000,"rate":0.25,"base":68000},
   {"over":1000000,"rate":0.30,"base":128000}]}'),
 (NULL,'NSSF','2022-07-01','{"employee_rate":0.10,"employer_rate":0.10}'),
 (NULL,'SDL','2022-07-01','{"rate":0.035}'),
 (NULL,'WCF','2022-07-01','{"rate":0.005}');

-- ---------- 13. REPORT FUNCTIONS AND VIEWS --------------------------
-- Trial balance as of a date (net debit / net credit per account)
CREATE OR REPLACE FUNCTION fn_trial_balance(p_company uuid, p_as_of date,
                                            p_project uuid DEFAULT NULL)
RETURNS TABLE (account_id uuid, code text, name text, type text,
               debit numeric, credit numeric)
LANGUAGE sql STABLE AS $$
  SELECT a.id, a.code, a.name, a.type,
         GREATEST(SUM(l.debit) - SUM(l.credit), 0),
         GREATEST(SUM(l.credit) - SUM(l.debit), 0)
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id AND e.status = 'posted'
    JOIN accounts a ON a.id = l.account_id
   WHERE l.company_id = p_company AND l.entry_date <= p_as_of
     AND (p_project IS NULL OR l.project_id = p_project)
   GROUP BY a.id, a.code, a.name, a.type
   ORDER BY a.code;
$$;

-- Activity in a period (used for Profit and Loss)
CREATE OR REPLACE FUNCTION fn_period_activity(p_company uuid, p_from date, p_to date,
                                              p_project uuid DEFAULT NULL,
                                              p_site uuid DEFAULT NULL)
RETURNS TABLE (account_id uuid, code text, name text, type text,
               debit numeric, credit numeric)
LANGUAGE sql STABLE AS $$
  SELECT a.id, a.code, a.name, a.type, SUM(l.debit), SUM(l.credit)
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id AND e.status = 'posted'
    JOIN accounts a ON a.id = l.account_id
   WHERE l.company_id = p_company AND l.entry_date BETWEEN p_from AND p_to
     AND (p_project IS NULL OR l.project_id = p_project)
     AND (p_site IS NULL OR l.site_id = p_site)
   GROUP BY a.id, a.code, a.name, a.type
   ORDER BY a.code;
$$;

CREATE VIEW v_receivables AS
  SELECT i.company_id, i.contact_id, i.id AS invoice_id, i.number, i.due_date,
         (i.total - i.amount_paid) AS balance,
         GREATEST(CURRENT_DATE - i.due_date, 0) AS days_overdue
    FROM invoices i WHERE i.status IN ('posted','partially_paid');

CREATE VIEW v_payables AS
  SELECT b.company_id, b.contact_id, b.id AS bill_id, b.number, b.due_date,
         (b.total - b.amount_paid) AS balance,
         GREATEST(CURRENT_DATE - b.due_date, 0) AS days_overdue
    FROM bills b WHERE b.status IN ('posted','partially_paid');

CREATE VIEW v_vat_summary AS
  SELECT company_id, date_trunc('month', issue_date)::date AS month,
         'output'::text AS kind, SUM(subtotal) AS net, SUM(tax_total) AS vat
    FROM invoices WHERE status IN ('posted','partially_paid','paid')
   GROUP BY 1, 2
  UNION ALL
  SELECT company_id, date_trunc('month', bill_date)::date, 'input', SUM(subtotal), SUM(tax_total)
    FROM bills WHERE status IN ('posted','partially_paid','paid')
   GROUP BY 1, 2
  UNION ALL
  SELECT company_id, date_trunc('month', expense_date)::date, 'input', SUM(amount), SUM(tax_amount)
    FROM expenses WHERE status = 'posted' AND tax_amount > 0
   GROUP BY 1, 2;

COMMIT;
