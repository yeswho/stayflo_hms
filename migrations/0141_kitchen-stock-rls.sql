-- Unit 15.5 (ADR-043, FR-28.5): kitchen requisitions and recipes. Property tenant data (rule 2, ADR-004), never
-- seen by partners (ADR-038). Requisitions change status as they are issued or closed, never deleted; a recipe's
-- lines are replaced on each save, and a recipe with no lines is deleted.
--> statement-breakpoint
ALTER TABLE stock_requisition ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_requisition
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_requisition AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stock_requisition TO stayflo_app;
--> statement-breakpoint
ALTER TABLE stock_requisition_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON stock_requisition_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON stock_requisition_line AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON stock_requisition_line TO stayflo_app;
--> statement-breakpoint
ALTER TABLE recipe ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON recipe
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON recipe AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON recipe TO stayflo_app;
--> statement-breakpoint
ALTER TABLE recipe_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON recipe_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON recipe_line AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON recipe_line TO stayflo_app;
