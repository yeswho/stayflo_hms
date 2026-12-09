-- rate_plan: tenant table (ADR-004). Plans are never deleted (reservations snapshot them), so no DELETE grant.
ALTER TABLE rate_plan ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON rate_plan
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON rate_plan TO stayflo_app;
--> statement-breakpoint
-- Derivation is one level deep (FR-4.1, ARCHITECTURE §6.3): a parent must be a base plan, and a plan with
-- children can't itself become derived. The service checks this with row locks and explains it; this
-- trigger is the backstop. A depth of one also rules out cycles.
CREATE FUNCTION rate_plan_check_derivation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM rate_plan p WHERE p.id = NEW.parent_id AND p.parent_id IS NOT NULL) THEN
      RAISE EXCEPTION 'rate plan % would derive from a derived plan', NEW.id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'rate_plan_depth';
    END IF;
    IF EXISTS (SELECT 1 FROM rate_plan c WHERE c.parent_id = NEW.id) THEN
      RAISE EXCEPTION 'rate plan % has derived plans, so it must stay a base plan', NEW.id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'rate_plan_depth';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER rate_plan_derivation_depth
  BEFORE INSERT OR UPDATE OF parent_id ON rate_plan
  FOR EACH ROW EXECUTE FUNCTION rate_plan_check_derivation();
