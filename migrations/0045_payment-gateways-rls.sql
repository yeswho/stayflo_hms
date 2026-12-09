-- Payment gateways (Unit 4.5). Settings and secrets are configuration the app role reads and upserts;
-- payment_intent is a state machine (mutable, never deleted). All tenant-isolated (ADR-004).
ALTER TABLE payment_gateway ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON payment_gateway
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payment_gateway TO stayflo_app;
--> statement-breakpoint
ALTER TABLE property_secret ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON property_secret
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON property_secret TO stayflo_app;
--> statement-breakpoint
ALTER TABLE payment_intent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON payment_intent
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payment_intent TO stayflo_app;
--> statement-breakpoint
-- payment (features/folio) → payment_intent (features/payments). Declared here rather than in Drizzle
-- because the folio schema can't import the payments feature (payments depends on folio).
ALTER TABLE payment ADD CONSTRAINT payment_payment_intent_fk FOREIGN KEY (payment_intent_id) REFERENCES payment_intent (id);
