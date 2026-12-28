-- The ARI push queue and its log (Unit 9.3, ADR-030). Dirty rows are work items: the app role and
-- tenant jobs insert, update and delete them. The sync log is append-only for the app role; the nightly
-- platform job prunes it.
ALTER TABLE channel_ari_dirty ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_ari_dirty
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON channel_ari_dirty TO stayflo_app;
--> statement-breakpoint
ALTER TABLE channel_sync_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_sync_log
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON channel_sync_log TO stayflo_app;
