-- routing_rule (Unit 4.3, ADR-011): a tenant table of configuration. Rules are added and removed, never edited.
ALTER TABLE routing_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON routing_rule
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON routing_rule TO stayflo_app;
--> statement-breakpoint
-- Two rules of the same match (one charge code, one category, or "all") on one reservation can't cover
-- the same day, so the most specific rule for a charge is always a single rule.
ALTER TABLE routing_rule ADD CONSTRAINT routing_rule_no_overlap EXCLUDE USING gist (
  reservation_id WITH =,
  (coalesce(match_charge_code_id::text, 'category:' || match_category, '*')) WITH =,
  daterange(valid_from, valid_to, '[)') WITH &&
);
