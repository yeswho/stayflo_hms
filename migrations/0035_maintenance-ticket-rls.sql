-- maintenance_ticket (Unit 3.3): tenant table. Tickets are closed, never deleted.
ALTER TABLE maintenance_ticket ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON maintenance_ticket
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON maintenance_ticket TO stayflo_app;
