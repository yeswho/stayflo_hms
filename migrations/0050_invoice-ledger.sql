-- Invoices (Unit 4.8, ADR-013/014, FR-13.1–13.3): RLS, grants, and immutability.
ALTER TABLE invoice_sequence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoice_sequence
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoice
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE invoice_posting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoice_posting
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
-- The counter is incremented in place (an upsert under its row lock); never deleted.
GRANT SELECT, INSERT, UPDATE ON invoice_sequence TO stayflo_app;
--> statement-breakpoint
-- Invoices: insert and read; afterwards only the print fields.
GRANT SELECT, INSERT ON invoice TO stayflo_app;
--> statement-breakpoint
GRANT UPDATE (print_count, last_printed_at, pdf_key) ON invoice TO stayflo_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON invoice_posting TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER invoice_posting_append_only BEFORE UPDATE OR DELETE ON invoice_posting
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Immutable for every role (the owner too): no DELETE; an UPDATE may only raise print_count, set
-- last_printed_at, and set pdf_key once. Everything printed on the invoice stays as issued.
CREATE OR REPLACE FUNCTION stayflo_guard_invoice() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice is immutable: issue a credit note instead' USING ERRCODE = 'SF001';
  END IF;
  IF (to_jsonb(NEW) - 'print_count' - 'last_printed_at' - 'pdf_key') IS DISTINCT FROM (to_jsonb(OLD) - 'print_count' - 'last_printed_at' - 'pdf_key')
    OR NEW.print_count < OLD.print_count
    OR (OLD.pdf_key IS NOT NULL AND NEW.pdf_key IS DISTINCT FROM OLD.pdf_key) THEN
    RAISE EXCEPTION 'invoice is immutable: issue a credit note instead' USING ERRCODE = 'SF001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_immutable BEFORE UPDATE OR DELETE ON invoice
  FOR EACH ROW EXECUTE FUNCTION stayflo_guard_invoice();
