-- Night audit (Unit 4.9, ARCHITECTURE §6.3, §7.3): RLS, grants, append-only acknowledgements, and the
-- business day's status machine.
ALTER TABLE night_audit_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON night_audit_run
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE night_audit_step ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON night_audit_step
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE night_audit_ack ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON night_audit_ack
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
-- Runs and steps change state as the audit goes; neither is ever deleted (history).
GRANT SELECT, INSERT, UPDATE ON night_audit_run TO stayflo_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON night_audit_step TO stayflo_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON night_audit_ack TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER night_audit_ack_append_only BEFORE UPDATE OR DELETE ON night_audit_ack
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- A business day only moves forward: open → auditing → closed (FR-14.4: a failed audit leaves the day
-- auditing until a retry closes it). Its date and property never change, and a closed day records when.
CREATE OR REPLACE FUNCTION stayflo_guard_business_day() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.property_id IS DISTINCT FROM OLD.property_id OR NEW.business_date IS DISTINCT FROM OLD.business_date THEN
    RAISE EXCEPTION 'business day % can''t be moved to another date or property', OLD.business_date USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status = 'auditing') OR (OLD.status = 'auditing' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'business day % can''t go from % to %', OLD.business_date, OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'closed' AND NEW.closed_at IS NULL THEN
    RAISE EXCEPTION 'a closed business day records when it closed' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'closed' AND (NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by IS DISTINCT FROM OLD.closed_by) THEN
    RAISE EXCEPTION 'business day % is closed', OLD.business_date USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER business_day_transition BEFORE UPDATE ON business_day
  FOR EACH ROW EXECUTE FUNCTION stayflo_guard_business_day();
