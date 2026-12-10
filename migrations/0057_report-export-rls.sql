-- Report exports (Unit 4.11): tenant isolation. Rows are requested, then completed once by the export job;
-- never deleted (the list of what was exported, and by whom).
ALTER TABLE report_export ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON report_export
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON report_export TO stayflo_app;
