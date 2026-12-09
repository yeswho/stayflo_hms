-- business_day: opened by property creation, advanced by night audit. Never deleted.
ALTER TABLE business_day ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON business_day
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON business_day TO stayflo_app;
--> statement-breakpoint
-- Property creation inserts the organization row when the Clerk webhook hasn't arrived yet
-- (insert ... on conflict do nothing; the RLS policy limits it to the session's own org).
GRANT INSERT ON organization TO stayflo_app;
