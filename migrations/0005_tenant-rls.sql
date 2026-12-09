-- Tenant isolation, layer 2 (ARCHITECTURE §5.2, ADR-004).
-- withTenant() runs every tenant transaction as `stayflo_app` with app.org_id set. That role is not
-- the table owner, so RLS always applies to it. withSystem() keeps the owner role, which bypasses RLS
-- (FORCE is deliberately not used, see ADR-004). Every new tenant table needs: ENABLE RLS, the
-- tenant_isolation policy, and explicit grants. There are no default privileges, so a missing grant fails closed.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stayflo_app') THEN
    CREATE ROLE stayflo_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint
-- Needed for SET ROLE when the migrating role is not a superuser (Postgres 16+, e.g. Neon's owner role)
GRANT stayflo_app TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO stayflo_app;
--> statement-breakpoint

-- Append-only guard shared by audit_log now and the ledger tables later. SQLSTATE SF001 → APPEND_ONLY.
CREATE OR REPLACE FUNCTION stayflo_reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'SF001';
END
$$;
--> statement-breakpoint

-- organization: the org row itself. Written by the Clerk mirror (system); tenants read it and update branding.
ALTER TABLE organization ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON organization
  USING (id = current_setting('app.org_id', true))
  WITH CHECK (id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, UPDATE ON organization TO stayflo_app;
--> statement-breakpoint

-- org_member: Clerk mirror, read-only for tenants.
ALTER TABLE org_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON org_member
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT ON org_member TO stayflo_app;
--> statement-breakpoint

-- property: no DELETE, properties are deactivated with is_active.
ALTER TABLE property ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON property
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON property TO stayflo_app;
--> statement-breakpoint

-- audit_log: append-only. Rows with a null org_id (platform events) are invisible to tenants.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON audit_log
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_log TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint

-- idempotency_key: written once per successful idempotent action; purged by a system job.
ALTER TABLE idempotency_key ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON idempotency_key
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT ON idempotency_key TO stayflo_app;
