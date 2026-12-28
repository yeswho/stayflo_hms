-- OTA booking revisions and their reservations (Unit 9.4, ADR-030). Revisions are kept for good: the app
-- role inserts them and updates only their status (no DELETE). Room links are inserted and repointed
-- when a cancelled room is booked again.
ALTER TABLE channel_booking ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_booking
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON channel_booking TO stayflo_app;
--> statement-breakpoint
GRANT UPDATE (kind, status, reason, detail, acked_at, applied_at, resolved_by, resolution) ON channel_booking TO stayflo_app;
--> statement-breakpoint
ALTER TABLE channel_booking_room ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON channel_booking_room
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON channel_booking_room TO stayflo_app;
