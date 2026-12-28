-- Unit 10.4 (ARCHITECTURE §7.6, ADR-033): a hotel's own domain is tenant data (rule 2, ADR-004). The app may
-- read, add, update (the checks) and delete (removing the domain).
ALTER TABLE website_domain ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON website_domain
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON website_domain TO stayflo_app;
--> statement-breakpoint
-- The subdomain resolver now also says where the site lives: its address and, once connected, its own domain,
-- so a request on the subdomain can be sent there. Same door as before (ADR-031): only a published site at an
-- active property of a group that still exists. The return type changes, so the function is replaced.
DROP FUNCTION stayflo_resolve_site(text);
--> statement-breakpoint
CREATE FUNCTION stayflo_resolve_site(p_slug text)
RETURNS TABLE (org_id text, property_id uuid, slug text, domain text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.org_id, w.property_id, w.slug, d.hostname
  FROM website w
  JOIN property p ON p.org_id = w.org_id AND p.id = w.property_id
  JOIN organization o ON o.id = w.org_id
  LEFT JOIN website_domain d ON d.property_id = w.property_id AND d.status = 'active'
  WHERE w.slug = p_slug AND w.published AND p.is_active AND o.status <> 'deleted'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_resolve_site(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_resolve_site(text) TO stayflo_app;
--> statement-breakpoint
-- A request on a hotel's own domain: the same answer, found by an active domain only. A pending or failed claim
-- never serves anything.
CREATE FUNCTION stayflo_resolve_site_domain(p_hostname text)
RETURNS TABLE (org_id text, property_id uuid, slug text, domain text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.org_id, w.property_id, w.slug, d.hostname
  FROM website_domain d
  JOIN website w ON w.property_id = d.property_id AND w.org_id = d.org_id
  JOIN property p ON p.org_id = w.org_id AND p.id = w.property_id
  JOIN organization o ON o.id = w.org_id
  WHERE d.hostname = p_hostname AND d.status = 'active' AND w.published AND w.slug IS NOT NULL
    AND p.is_active AND o.status <> 'deleted'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_resolve_site_domain(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_resolve_site_domain(text) TO stayflo_app;
--> statement-breakpoint
-- What other claims on a name exist, across every tenant, without showing them: whether one is active (a
-- second can't be) and whether one added the name to the hosting project (then removing ours must leave it).
-- p_except is the caller's own row, or null.
CREATE FUNCTION stayflo_domain_claims(p_hostname text, p_except uuid)
RETURNS TABLE (active_elsewhere boolean, added_elsewhere boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(bool_or(status = 'active'), false), coalesce(bool_or(provider_added), false)
  FROM website_domain
  WHERE hostname = p_hostname AND (p_except IS NULL OR id <> p_except)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_domain_claims(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_domain_claims(text, uuid) TO stayflo_app;
