-- Supplier bill numbers are unique per supplier within a company.
-- Voided bills release the number for reuse.
BEGIN;

CREATE UNIQUE INDEX uq_bills_supplier_bill_no
  ON bills (company_id, contact_id, supplier_bill_no)
  WHERE supplier_bill_no IS NOT NULL AND status <> 'void';

COMMIT;
