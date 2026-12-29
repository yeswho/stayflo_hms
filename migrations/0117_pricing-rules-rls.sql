-- Unit 12.3 (ADR-039): dynamic pricing rules are property tenant data. Rules can be deleted (they hold
-- no history; every price they change is audited), so the app role may DELETE them.
ALTER TABLE pricing_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON pricing_rule
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON pricing_rule TO stayflo_app;
--> statement-breakpoint
-- A partner (Unit 12.2) never sees the hotel's pricing rules
CREATE POLICY partner_scope ON pricing_rule AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL)
  WITH CHECK (stayflo_partner_account() IS NULL);
