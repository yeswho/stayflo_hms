-- Unit 14.4 (FR-27.4): an event's guest list is property tenant data (rule 2, ADR-004); partners (ADR-038)
-- never see it.
ALTER TABLE event_attendee ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_attendee
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_attendee AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- A guest list is edited freely: a save replaces it
GRANT SELECT, INSERT, UPDATE, DELETE ON event_attendee TO stayflo_app;
