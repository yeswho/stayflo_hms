-- Unit 2.3: modifying a stay removes the nights it no longer covers. A night that night audit has already
-- posted (posted_posting_id set) is history: it can't be deleted, and its price can't change (SF001).
GRANT DELETE ON reservation_night TO stayflo_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION stayflo_guard_posted_night() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.posted_posting_id IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.amount_minor <> OLD.amount_minor OR NEW.stay_date <> OLD.stay_date) THEN
    RAISE EXCEPTION 'night % of reservation % is posted: % is not allowed', OLD.stay_date, OLD.reservation_id, TG_OP USING ERRCODE = 'SF001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reservation_night_posted_guard BEFORE UPDATE OR DELETE ON reservation_night
  FOR EACH ROW EXECUTE FUNCTION stayflo_guard_posted_night();
