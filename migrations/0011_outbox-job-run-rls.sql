-- outbox: tenants may only append events for their own org (emit() inside withTenant). The relay reads
-- and updates rows through withSystem() as the owner, which RLS doesn't apply to (ENABLE, not FORCE: ADR-004).
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_emit ON outbox FOR INSERT TO stayflo_app
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT INSERT ON outbox TO stayflo_app;
--> statement-breakpoint
-- job_run: written by the worker. A tenant job handler marks its own row succeeded in the same
-- transaction as its effects, so stayflo_app may read and update its org's rows.
ALTER TABLE job_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON job_run
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, UPDATE ON job_run TO stayflo_app;
