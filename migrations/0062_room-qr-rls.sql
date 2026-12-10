-- room_qr (Unit 5.3, ADR-026): a tenant table with RLS, created with every room, and the one function that
-- turns a public token into its tenant without bypassing RLS for the caller.
ALTER TABLE room_qr ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON room_qr
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON room_qr TO stayflo_app;
--> statement-breakpoint
-- 32 random bytes as base64url (43 characters), from two v4 UUIDs (244 random bits): gen_random_uuid() is
-- built in, so this needs no pgcrypto. The app's rotate action uses crypto.randomBytes(32) for the same format.
CREATE OR REPLACE FUNCTION stayflo_new_room_token() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT translate(rtrim(encode(decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '='), '+/', '-_')
$$;
--> statement-breakpoint
-- Every room gets a code when it is created, whichever path creates it (settings, bulk add, import).
-- Runs as the inserting role, so RLS checks the row like any other insert.
CREATE OR REPLACE FUNCTION stayflo_room_qr_on_room() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO room_qr (org_id, property_id, room_id, token) VALUES (NEW.org_id, NEW.property_id, NEW.id, stayflo_new_room_token());
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER room_qr_on_room AFTER INSERT ON room FOR EACH ROW EXECUTE FUNCTION stayflo_room_qr_on_room();
--> statement-breakpoint
INSERT INTO room_qr (org_id, property_id, room_id, token)
  SELECT org_id, property_id, id, stayflo_new_room_token() FROM room;
--> statement-breakpoint
-- The public guest page (/r/<token>) has no session and so no org. This returns only the tenant, property
-- and room of an active room at an active property; nothing else is readable without app.org_id.
CREATE OR REPLACE FUNCTION stayflo_resolve_room_qr(p_token text)
RETURNS TABLE (org_id text, property_id uuid, room_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT q.org_id, q.property_id, q.room_id
  FROM room_qr q
  JOIN room r ON r.org_id = q.org_id AND r.id = q.room_id
  JOIN property p ON p.org_id = q.org_id AND p.id = q.property_id
  WHERE q.token = p_token AND r.is_active AND p.is_active
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_resolve_room_qr(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_resolve_room_qr(text) TO stayflo_app;
