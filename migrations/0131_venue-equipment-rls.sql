-- Venue categories and equipment (FR-27.1): a venue's equipment is property tenant data (rule 2, ADR-004);
-- partners (ADR-038) never see it.
ALTER TABLE venue_equipment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON venue_equipment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON venue_equipment AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- Saving a venue replaces its equipment list
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_equipment TO stayflo_app;
--> statement-breakpoint
-- A ticket about an item keeps its venue and the item's name (`asset`) when the item is taken off the venue:
-- only the item column is cleared (Postgres 15+ column list; Drizzle can't express it).
ALTER TABLE maintenance_ticket ADD CONSTRAINT maintenance_ticket_venue_equipment_fk
  FOREIGN KEY (org_id, property_id, venue_equipment_id) REFERENCES venue_equipment (org_id, property_id, id)
  ON DELETE SET NULL (venue_equipment_id);
--> statement-breakpoint
CREATE INDEX maintenance_ticket_venue_equipment_idx ON maintenance_ticket (venue_equipment_id) WHERE venue_equipment_id IS NOT NULL;
