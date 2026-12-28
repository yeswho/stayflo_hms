-- Channel mappings (Unit 9.2, ADR-030). Configuration, not ledger: saving replaces a connection's rows,
-- so the app role may delete them.
ALTER TABLE channel_mapping ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_mapping
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON channel_mapping TO stayflo_app;
