-- Unit 15.4 (ADR-043, FR-28.4): stores. Property tenant data (rule 2, ADR-004), never seen by partners (ADR-038).
-- Stores and items are edited (switched off, never deleted); balances are updated only by the movement service;
-- movements and counts are ledger (read and insert; the shared guard refuses UPDATE and DELETE).
ALTER TABLE store ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON store
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON store AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON store TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_item
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_item AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stock_item TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_balance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_balance
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_balance AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stock_balance TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_movement ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_movement
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_movement AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON stock_movement TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_count ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_count
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_count AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON stock_count TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_count_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_count_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_count_line AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON stock_count_line TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER stock_movement_append_only BEFORE UPDATE OR DELETE ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER stock_count_append_only BEFORE UPDATE OR DELETE ON stock_count
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER stock_count_line_append_only BEFORE UPDATE OR DELETE ON stock_count_line
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Recorded on the property's open business day, like folio postings (ADR-018)
CREATE TRIGGER stock_movement_business_date BEFORE INSERT ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER stock_count_business_date BEFORE INSERT ON stock_count
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
