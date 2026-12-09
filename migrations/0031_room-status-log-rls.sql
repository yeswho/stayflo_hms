-- room_status_log (Unit 3.1): tenant table, append-only. The app role reads and inserts; history is
-- never changed or removed.
ALTER TABLE room_status_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON room_status_log
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON room_status_log TO stayflo_app;
