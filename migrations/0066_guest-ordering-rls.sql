-- guest_access_attempt (Unit 5.5, ADR-026): a tenant table with RLS. Rows are only added by the app; the
-- seven-day prune (Unit 5.7) runs in the worker.
ALTER TABLE guest_access_attempt ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON guest_access_attempt
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON guest_access_attempt TO stayflo_app;
