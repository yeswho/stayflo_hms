-- menu_category and menu_item (Unit 5.2): tenant tables. The app deactivates rather than deletes, so there is
-- no DELETE grant; import rollback (Unit 6.4) decides how batch rows are removed.
ALTER TABLE menu_category ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON menu_category
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON menu_category TO stayflo_app;
--> statement-breakpoint
ALTER TABLE menu_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON menu_item
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON menu_item TO stayflo_app;
