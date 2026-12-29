-- Unit 12.1 (ADR-037): group blocks are property tenant data (rule 2, ADR-004). A block is never removed,
-- only released; its room types, nights and deposit schedule are edited, so those may be deleted. The hourly
-- sweep that finds blocks to release and deposits to remind reads group_block as the system (ADR-004 owner).
ALTER TABLE group_block ADD CONSTRAINT group_block_folio_fk FOREIGN KEY (org_id, property_id, folio_id) REFERENCES folio (org_id, property_id, id);
--> statement-breakpoint
ALTER TABLE group_block ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON group_block
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON group_block TO stayflo_app;
--> statement-breakpoint
ALTER TABLE group_block_room ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON group_block_room
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON group_block_room TO stayflo_app;
--> statement-breakpoint
ALTER TABLE group_block_night ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON group_block_night
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON group_block_night TO stayflo_app;
--> statement-breakpoint
ALTER TABLE group_block_deposit ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON group_block_deposit
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON group_block_deposit TO stayflo_app;
