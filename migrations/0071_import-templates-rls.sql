-- Import templates (Unit 6.2, ARCHITECTURE §6.3): tenant isolation. A template is saved over, never deleted:
-- batches keep pointing at the template their mapping came from.
ALTER TABLE import_template ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON import_template
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON import_template TO stayflo_app;
