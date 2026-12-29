-- Unit 11.4 (ADR-036): the group's reporting currency and its exchange rates are tenant data (rule 2,
-- ADR-004), at group level (no property). Settings are read, made and changed; rates may also be removed
-- (reference data, not ledger). The nightly NRB fan-out reads group_setting as the system (ADR-004 owner).
ALTER TABLE group_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON group_setting
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON group_setting TO stayflo_app;
--> statement-breakpoint
ALTER TABLE fx_rate ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON fx_rate
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON fx_rate TO stayflo_app;
