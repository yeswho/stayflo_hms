-- payment (Unit 4.4): money in and out of folios. Append-only like folio_posting (ADR-008): read and
-- insert only for the app role, and the shared guard refuses UPDATE and DELETE for every role.
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON payment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON payment TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER payment_append_only BEFORE UPDATE OR DELETE ON payment
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
