-- Accounting setup (Unit 4.1, ADR-010): tenant tables. Accounts, charge codes and tax codes are
-- deactivated or ended, never deleted (postings will reference them); tax rules are configuration and
-- can be removed.
ALTER TABLE account ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON account
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON account TO stayflo_app;
--> statement-breakpoint
ALTER TABLE charge_code ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON charge_code
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON charge_code TO stayflo_app;
--> statement-breakpoint
ALTER TABLE tax_code ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON tax_code
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tax_code TO stayflo_app;
--> statement-breakpoint
ALTER TABLE tax_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON tax_rule
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON tax_rule TO stayflo_app;
--> statement-breakpoint
-- Versions of one tax code never overlap: at most one rate per code on any business date (null = open-ended)
ALTER TABLE tax_code ADD CONSTRAINT tax_code_no_overlap
  EXCLUDE USING gist (property_id WITH =, code WITH =, daterange(valid_from, valid_to, '[)') WITH &&);
--> statement-breakpoint
-- A charge code's slabs for one tax code never overlap (null bounds = open-ended)
ALTER TABLE tax_rule ADD CONSTRAINT tax_rule_no_overlap
  EXCLUDE USING gist (charge_code_id WITH =, tax_code_id WITH =, int8range(slab_min_minor, slab_max_minor, '[)') WITH &&);
