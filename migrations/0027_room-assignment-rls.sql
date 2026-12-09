-- room_assignment (ADR-005, Unit 2.4): tenant table; rows are released, never deleted.
ALTER TABLE room_assignment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON room_assignment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON room_assignment TO stayflo_app;
--> statement-breakpoint
-- A room can't be held twice for the same night. Out-of-service blocks only flag a room (FR-3.3), so they
-- stay out of the guarantee; out-of-order blocks are in it, so a room can't be both out of order and sold.
ALTER TABLE room_assignment ADD CONSTRAINT room_assignment_no_overlap
  EXCLUDE USING gist (room_id WITH =, stay WITH &&)
  WHERE (released_at IS NULL AND block_type IS DISTINCT FROM 'out_of_service');
--> statement-breakpoint
-- Tape chart range reads (Unit 2.5) and "what holds this room on these nights"
CREATE INDEX room_assignment_property_stay_idx ON room_assignment USING gist (property_id, stay) WHERE released_at IS NULL;
--> statement-breakpoint
-- Only the release can change a row: everything else is replaced by a new row
CREATE OR REPLACE FUNCTION stayflo_guard_assignment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.released_at IS NOT NULL
    OR (NEW.room_id, NEW.kind, NEW.reservation_id, NEW.block_type, NEW.block_reason, NEW.start_date, NEW.end_date)
      IS DISTINCT FROM (OLD.room_id, OLD.kind, OLD.reservation_id, OLD.block_type, OLD.block_reason, OLD.start_date, OLD.end_date) THEN
    RAISE EXCEPTION 'room_assignment % can only be released', OLD.id USING ERRCODE = 'SF001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER room_assignment_release_only BEFORE UPDATE ON room_assignment
  FOR EACH ROW EXECUTE FUNCTION stayflo_guard_assignment();
