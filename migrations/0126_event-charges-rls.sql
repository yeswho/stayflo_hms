-- Unit 14.3 (FR-27.2, FR-27.3): an event's meals and charges and the property's event terms are property
-- tenant data (rule 2, ADR-004); partners (ADR-038) never see them.
ALTER TABLE event_meal ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_meal
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_meal AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- Meals and lines are replaced with the event's sessions on each save
GRANT SELECT, INSERT, UPDATE, DELETE ON event_meal TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_line AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON event_line TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_setting
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_setting AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- One row per property, edited in place
GRANT SELECT, INSERT, UPDATE ON event_setting TO stayflo_app;
--> statement-breakpoint
-- The accounting template's event additions for properties set up before Unit 14.3: revenue account 4400
-- and the charge codes closing and cancelling an event post to. A property whose 4400 is taken by an account
-- that isn't revenue, or that already uses one of these codes, keeps what it has (an accountant adds them).
INSERT INTO account (org_id, property_id, code, name, type)
SELECT g.org_id, g.property_id, '4400', 'Banquet & events', 'revenue'
FROM account g
WHERE g.system_key = 'guest_ledger'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO charge_code (org_id, property_id, code, name, category, revenue_account_id, system_key)
SELECT g.org_id, g.property_id, c.code, c.name, 'misc', r.id, c.system_key
FROM account g
JOIN account r ON r.org_id = g.org_id AND r.property_id = g.property_id AND r.code = '4400' AND r.type = 'revenue'
CROSS JOIN (VALUES
  ('HALL', 'Hall hire', 'event_hall'),
  ('EVENT_PKG', 'Event package', 'event_package'),
  ('EVENT_EXTRA', 'Event extras', 'event_extra'),
  ('EVENT_CXL', 'Event cancellation fee', 'event_cancellation_fee')
) AS c(code, name, system_key)
WHERE g.system_key = 'guest_ledger'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Their taxes, as the template gives them: Nepal service charge and VAT (a cancellation fee VAT only), India
-- GST at 18 %, elsewhere none. Every version of each tax code, as the seed links them.
INSERT INTO tax_rule (org_id, property_id, charge_code_id, tax_code_id)
SELECT cc.org_id, cc.property_id, cc.id, t.id
FROM charge_code cc
JOIN property p ON p.org_id = cc.org_id AND p.id = cc.property_id
JOIN tax_code t ON t.org_id = cc.org_id AND t.property_id = cc.property_id AND t.code = ANY (
  CASE
    WHEN p.country = 'NP' AND cc.system_key = 'event_cancellation_fee' THEN ARRAY['VAT']
    WHEN p.country = 'NP' THEN ARRAY['SC', 'VAT']
    WHEN p.country = 'IN' THEN ARRAY['CGST9', 'SGST9']
    ELSE ARRAY[]::text[]
  END)
WHERE cc.system_key IN ('event_hall', 'event_package', 'event_extra', 'event_cancellation_fee')
  AND NOT EXISTS (SELECT 1 FROM tax_rule x WHERE x.charge_code_id = cc.id);
