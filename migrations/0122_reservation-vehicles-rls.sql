-- Unit 14.1 (FR-26.1): vehicles on a stay are property tenant data (rule 2, ADR-004). Saving a stay's
-- vehicles replaces its list, so rows are deleted; deleting an imported reservation (import rollback)
-- cascades to its vehicles. Partners (ADR-038) never see vehicles: the restrictive policy refuses every row
-- in a partner's transaction.
ALTER TABLE reservation_vehicle ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON reservation_vehicle
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON reservation_vehicle AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL)
  WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON reservation_vehicle TO stayflo_app;
