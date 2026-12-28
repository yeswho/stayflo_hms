-- OTA channel connections (Unit 9.1, ADR-030). Configuration: the app role reads, inserts and updates;
-- a connection is never deleted, only marked disconnected (the booking history of 9.4 points at it).
ALTER TABLE channel_connection ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_connection
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON channel_connection TO stayflo_app;
