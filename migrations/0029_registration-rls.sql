-- registration (Unit 2.7): tenant table. The service can update a record (signature, scans) but never
-- deletes one: it is the police-reporting trail of a stay.
ALTER TABLE registration ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON registration
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON registration TO stayflo_app;
