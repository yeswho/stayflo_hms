-- Unit 15.3 (ADR-043, FR-28.3): cash transfers and cash counts are ledger (read and insert; the shared guard
-- refuses UPDATE and DELETE). Property tenant data (rule 2, ADR-004), never seen by partners (ADR-038).
ALTER TABLE cash_transfer ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON cash_transfer
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON cash_transfer AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON cash_transfer TO stayflo_app;
--> statement-breakpoint
ALTER TABLE cash_count ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON cash_count
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON cash_count AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON cash_count TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER cash_transfer_append_only BEFORE UPDATE OR DELETE ON cash_transfer
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER cash_count_append_only BEFORE UPDATE OR DELETE ON cash_count
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Recorded on the property's open business day, like folio postings (ADR-018)
CREATE TRIGGER cash_transfer_business_date BEFORE INSERT ON cash_transfer
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER cash_count_business_date BEFORE INSERT ON cash_count
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
