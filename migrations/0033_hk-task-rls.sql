-- hk_task (Unit 3.2): tenant table. Tasks are assigned, started, finished or skipped, never deleted.
ALTER TABLE hk_task ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON hk_task
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON hk_task TO stayflo_app;
