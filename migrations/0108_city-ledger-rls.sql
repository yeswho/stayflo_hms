-- Unit 11.3 (ADR-035): the city ledger is tenant data (rule 2, ADR-004). Company accounts are configuration
-- (read, insert, update; never deleted). Items, payments, allocations and write-offs are ledger: read and
-- insert only, and the shared guard refuses UPDATE and DELETE for every role (ADR-008).
ALTER TABLE company_account ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON company_account
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON company_account TO stayflo_app;
--> statement-breakpoint
ALTER TABLE ar_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ar_item
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE ar_payment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ar_payment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE ar_allocation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ar_allocation
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE ar_write_off ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ar_write_off
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON ar_item, ar_payment, ar_allocation, ar_write_off TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER ar_item_append_only BEFORE UPDATE OR DELETE ON ar_item
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER ar_payment_append_only BEFORE UPDATE OR DELETE ON ar_payment
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER ar_allocation_append_only BEFORE UPDATE OR DELETE ON ar_allocation
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER ar_write_off_append_only BEFORE UPDATE OR DELETE ON ar_write_off
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Payments and write-offs belong to the property's open business day, like folio postings (ADR-018)
CREATE TRIGGER ar_payment_business_date BEFORE INSERT ON ar_payment
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER ar_write_off_business_date BEFORE INSERT ON ar_write_off
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
-- A window billed to a company account: an account of the same property (composite FK, rule 2)
ALTER TABLE folio ADD CONSTRAINT folio_company_account_fk FOREIGN KEY (org_id, property_id, company_account_id)
  REFERENCES company_account (org_id, property_id, id);
--> statement-breakpoint
CREATE INDEX folio_company_account_idx ON folio (company_account_id) WHERE company_account_id IS NOT NULL;
