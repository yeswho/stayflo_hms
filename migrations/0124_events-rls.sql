-- Unit 14.2 (FR-27.1, ADR-042): venues and event bookings are property tenant data (rule 2, ADR-004).
-- Partners (ADR-038) never see them: the restrictive policy refuses every row in a partner's transaction.
ALTER TABLE venue ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON venue
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON venue AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- Venues are deactivated, never deleted
GRANT SELECT, INSERT, UPDATE ON venue TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_sequence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_sequence
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_sequence AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON event_sequence TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- Events are cancelled or lost, never deleted
GRANT SELECT, INSERT, UPDATE ON event TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_day ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_day
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_day AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- Saving an event replaces its days and sessions
GRANT SELECT, INSERT, UPDATE, DELETE ON event_day TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_session ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_session
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_session AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON event_session TO stayflo_app;
--> statement-breakpoint
-- Two confirmed (or completed) events never share a venue at the same time (ADR-042, as ADR-005 for rooms).
-- Enquiries and tentative holds only warn, so their sessions stay out of it.
ALTER TABLE event_session ADD CONSTRAINT event_session_no_overlap
  EXCLUDE USING gist (venue_id WITH =, during WITH &&) WHERE (blocks_venue);
--> statement-breakpoint
-- The venue calendar and the overlap check: what is booked at the property in a stretch of time
CREATE INDEX event_session_property_during_idx ON event_session USING gist (property_id, during);
