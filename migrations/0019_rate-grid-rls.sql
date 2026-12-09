-- rate_price and rate_restriction: tenant tables (ADR-004).
-- Prices are overwritten, never deleted: a night without a price can't be sold, and past prices stay as
-- history. Restrictions are deleted when cleared (an empty restriction row is not allowed).
ALTER TABLE rate_price ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON rate_price
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON rate_price TO stayflo_app;
--> statement-breakpoint
ALTER TABLE rate_restriction ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON rate_restriction
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_restriction TO stayflo_app;
--> statement-breakpoint
-- Only base plans hold prices (ADR-007): a derived plan's price is computed from its parent. The service
-- refuses this with an explanation; the trigger is the backstop.
CREATE FUNCTION rate_price_check_base_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM rate_plan p WHERE p.id = NEW.rate_plan_id AND p.parent_id IS NOT NULL) THEN
    RAISE EXCEPTION 'rate plan % is derived and has no prices of its own', NEW.rate_plan_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'rate_price_base_plan';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER rate_price_base_plan
  BEFORE INSERT OR UPDATE ON rate_price
  FOR EACH ROW EXECUTE FUNCTION rate_price_check_base_plan();
