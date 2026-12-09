-- guest: group-shared tenant table (ADR-002, ADR-004). No DELETE grant: reservations and folios will point
-- at guests, and erasure on request anonymizes the row instead (PRD NFR data retention).
ALTER TABLE guest ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON guest
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON guest TO stayflo_app;
--> statement-breakpoint
-- Prefix search (FR-5.2): `lower(col) LIKE 'abc%'` can use a btree index only with text_pattern_ops.
-- Email is stored lowercased and phone normalized, so they are indexed as they are.
CREATE INDEX guest_org_last_first_idx ON guest (org_id, lower(last_name) text_pattern_ops, lower(first_name) text_pattern_ops);
--> statement-breakpoint
CREATE INDEX guest_org_first_idx ON guest (org_id, lower(first_name) text_pattern_ops);
--> statement-breakpoint
CREATE INDEX guest_org_email_idx ON guest (org_id, email text_pattern_ops);
--> statement-breakpoint
CREATE INDEX guest_org_phone_idx ON guest (org_id, phone text_pattern_ops);
