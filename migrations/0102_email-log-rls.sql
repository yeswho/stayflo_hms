-- Unit 10.3: the email log is tenant data (rule 2, ADR-004). Append-only: the app may read and insert.
ALTER TABLE email_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON email_log
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON email_log TO stayflo_app;
