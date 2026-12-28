-- Unit 11.1 (ADR-034): a document's CBMS sync is tenant data (rule 2, ADR-004). Rows are created with the
-- invoice and updated by the sync job; they are never deleted (IRD audit trail).
ALTER TABLE cbms_sync ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON cbms_sync
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON cbms_sync TO stayflo_app;
