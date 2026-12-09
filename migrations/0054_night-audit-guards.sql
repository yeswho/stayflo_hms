-- Night audit (Unit 4.10, ADR-018): daily_stat RLS; postings paused while a day is audited; posted nights
-- tied to their posting.
ALTER TABLE daily_stat ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON daily_stat
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
-- The statistics step rewrites its row when it runs again
GRANT SELECT, INSERT, UPDATE ON daily_stat TO stayflo_app;
--> statement-breakpoint
-- Postings belong to the property's open business day (ADR-008). While the day is being audited, only the
-- audit posts: its transactions set `stayflo.night_audit = 'on'` locally (ADR-018: new postings blocked).
-- A property without business_day rows (older fixtures) is unaffected.
CREATE OR REPLACE FUNCTION stayflo_posting_business_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_date_of_property date;
  day_status text;
BEGIN
  SELECT current_business_date INTO current_date_of_property FROM property WHERE id = NEW.property_id;
  IF current_date_of_property IS DISTINCT FROM NEW.business_date THEN
    RAISE EXCEPTION 'A posting is made on the business date % (got %)', current_date_of_property, NEW.business_date USING ERRCODE = '23514';
  END IF;
  SELECT status::text INTO day_status FROM business_day WHERE property_id = NEW.property_id AND business_date = NEW.business_date;
  IF day_status = 'auditing' AND coalesce(current_setting('stayflo.night_audit', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Night audit of % is running: postings are paused until it closes the day', NEW.business_date USING ERRCODE = 'SF002';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
ALTER TABLE reservation_night ADD CONSTRAINT reservation_night_posted_fk FOREIGN KEY (posted_posting_id) REFERENCES folio_posting (id);
--> statement-breakpoint
-- A posted night is history: not deleted, its price and date fixed, and its posting set once.
CREATE OR REPLACE FUNCTION stayflo_guard_posted_night() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.posted_posting_id IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.amount_minor <> OLD.amount_minor OR NEW.stay_date <> OLD.stay_date OR NEW.posted_posting_id IS DISTINCT FROM OLD.posted_posting_id) THEN
    RAISE EXCEPTION 'night % of reservation % is posted: % is not allowed', OLD.stay_date, OLD.reservation_id, TG_OP USING ERRCODE = 'SF001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
