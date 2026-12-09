-- property_member: per-property roles. Tenants grant, change and revoke through the staff actions.
-- The Clerk mirror (system) deletes rows when a membership is removed.
ALTER TABLE property_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON property_member
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON property_member TO stayflo_app;
