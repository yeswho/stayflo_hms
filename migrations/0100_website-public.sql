-- The public hotel website (Unit 10.2, ARCHITECTURE §7.6, ADR-031). A request for `{slug}.<SITE_DOMAIN>` has no
-- session: this resolver is its one door into a tenant, as stayflo_resolve_room_qr is for room QR codes
-- (ADR-026). It returns only the org and property of a published site at an active property of a group that
-- still exists; everything after runs in withTenant for that org, under RLS.
CREATE OR REPLACE FUNCTION stayflo_resolve_site(p_slug text)
RETURNS TABLE (org_id text, property_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.org_id, w.property_id
  FROM website w
  JOIN property p ON p.org_id = w.org_id AND p.id = w.property_id
  JOIN organization o ON o.id = w.org_id
  WHERE w.slug = p_slug AND w.published AND p.is_active AND o.status <> 'deleted'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_resolve_site(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_resolve_site(text) TO stayflo_app;
