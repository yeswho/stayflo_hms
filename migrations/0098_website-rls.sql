-- The direct booking website (Unit 10.1, ARCHITECTURE §7.6). Configuration, not ledger: the editor updates the
-- site row, and a removed photograph's row is deleted.
ALTER TABLE website ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON website
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON website TO stayflo_app;
--> statement-breakpoint
ALTER TABLE website_media ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON website_media
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON website_media TO stayflo_app;
