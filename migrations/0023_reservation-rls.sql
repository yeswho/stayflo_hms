-- reservation, reservation_night, confirmation_sequence, folio: tenant tables (ADR-004).
-- No DELETE grants: reservations are cancelled, not deleted; Unit 2.3 adds what modifying nights needs.
ALTER TABLE reservation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON reservation
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON reservation TO stayflo_app;
--> statement-breakpoint
ALTER TABLE reservation_night ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON reservation_night
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON reservation_night TO stayflo_app;
--> statement-breakpoint
ALTER TABLE confirmation_sequence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON confirmation_sequence
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON confirmation_sequence TO stayflo_app;
--> statement-breakpoint
ALTER TABLE folio ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON folio
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON folio TO stayflo_app;
--> statement-breakpoint
-- A folio window belongs to a reservation of the same org and property. Declared here because the folio
-- schema can't import the reservation schema (reservations depends on folio, not the other way round).
ALTER TABLE folio ADD CONSTRAINT folio_reservation_fk FOREIGN KEY (org_id, property_id, reservation_id)
  REFERENCES reservation (org_id, property_id, id);
--> statement-breakpoint
-- Range queries over stays (tape chart, Unit 2.5): which reservations overlap a window.
CREATE INDEX reservation_property_stay_idx ON reservation USING gist (property_id, stay);
