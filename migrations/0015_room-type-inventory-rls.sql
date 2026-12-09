-- room_type_inventory: tenant table (ADR-004). Rows are never deleted: past nights are history, and a
-- deactivated room type keeps its rows with physical = 0. So no DELETE grant.
ALTER TABLE room_type_inventory ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON room_type_inventory
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON room_type_inventory TO stayflo_app;
--> statement-breakpoint
-- Backfill: room types created before this migration (Unit 1.1) get their 730 nights now, from each
-- property's business date, instead of waiting for the worker's daily job. Same rows as materialize().
INSERT INTO room_type_inventory (org_id, property_id, room_type_id, stay_date, physical)
SELECT rt.org_id, rt.property_id, rt.id, night::date,
  (SELECT count(*)::int FROM room r WHERE r.org_id = rt.org_id AND r.room_type_id = rt.id AND r.is_active)
FROM room_type rt
JOIN property p ON p.org_id = rt.org_id AND p.id = rt.property_id
CROSS JOIN LATERAL generate_series(p.current_business_date, p.current_business_date + 729, interval '1 day') AS night
WHERE rt.is_active
ON CONFLICT (room_type_id, stay_date) DO NOTHING;
