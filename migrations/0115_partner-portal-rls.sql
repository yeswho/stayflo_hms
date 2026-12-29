-- Unit 12.2 (ADR-038): the partner portal. partner_member and rate_plan_account are property tenant data
-- (rule 2, ADR-004). A partner's transaction also sets app.partner_account_id: the restrictive partner_scope
-- policies below then hide every other account's bookings, items, payments, users and private plans, even
-- inside the right organization. Staff transactions never set it, so these policies change nothing for them.
ALTER TABLE reservation ADD CONSTRAINT reservation_company_account_fk FOREIGN KEY (org_id, property_id, company_account_id) REFERENCES company_account (org_id, property_id, id);
--> statement-breakpoint
ALTER TABLE partner_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON partner_member
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON partner_member TO stayflo_app;
--> statement-breakpoint
ALTER TABLE rate_plan_account ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON rate_plan_account
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON rate_plan_account TO stayflo_app;
--> statement-breakpoint
-- The partner's own account, or no partner at all
CREATE FUNCTION stayflo_partner_account() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.partner_account_id', true), '')::uuid $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_partner_account() TO stayflo_app;
--> statement-breakpoint
CREATE POLICY partner_scope ON reservation AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account());
--> statement-breakpoint
CREATE POLICY partner_scope ON company_account AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR id = stayflo_partner_account());
--> statement-breakpoint
CREATE POLICY partner_scope ON ar_item AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account());
--> statement-breakpoint
CREATE POLICY partner_scope ON ar_payment AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account());
--> statement-breakpoint
CREATE POLICY partner_scope ON ar_allocation AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR EXISTS (SELECT 1 FROM ar_item i WHERE i.id = ar_allocation.item_id))
  WITH CHECK (stayflo_partner_account() IS NULL OR EXISTS (SELECT 1 FROM ar_item i WHERE i.id = ar_allocation.item_id));
--> statement-breakpoint
CREATE POLICY partner_scope ON ar_write_off AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR EXISTS (SELECT 1 FROM ar_item i WHERE i.id = ar_write_off.item_id))
  WITH CHECK (stayflo_partner_account() IS NULL OR EXISTS (SELECT 1 FROM ar_item i WHERE i.id = ar_write_off.item_id));
--> statement-breakpoint
CREATE POLICY partner_scope ON partner_member AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account());
--> statement-breakpoint
CREATE POLICY partner_scope ON rate_plan_account AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account())
  WITH CHECK (stayflo_partner_account() IS NULL OR company_account_id = stayflo_partner_account());
--> statement-breakpoint
-- A private plan shows only to the accounts linked to it (the subquery reads rate_plan_account as the
-- partner, so only its own links)
CREATE POLICY partner_scope ON rate_plan AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL OR NOT is_private OR EXISTS (SELECT 1 FROM rate_plan_account l WHERE l.rate_plan_id = rate_plan.id))
  WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
-- A partner opening the portal: its invitations to the addresses Clerk verified become its own. Returns how
-- many were claimed. The app passes the signed-in user and its verified addresses, never input.
CREATE FUNCTION stayflo_partner_claim(p_user_id text, p_emails text[])
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  WITH claimed AS (
    UPDATE partner_member m
    SET user_id = p_user_id, status = 'active', claimed_at = now(), updated_at = now()
    WHERE m.status = 'invited' AND m.user_id IS NULL
      AND m.email = ANY (SELECT lower(e) FROM unnest(p_emails) e)
    RETURNING 1
  )
  SELECT count(*)::integer FROM claimed
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_partner_claim(text, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_partner_claim(text, text[]) TO stayflo_app;
--> statement-breakpoint
-- The portals a signed-in user may open: active memberships of active accounts at active properties of
-- groups that still exist. The tenant of every portal call comes from here (ADR-038).
CREATE FUNCTION stayflo_partner_memberships(p_user_id text)
RETURNS TABLE (member_id uuid, org_id text, property_id uuid, company_account_id uuid, account_name text, account_kind text, property_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.org_id, m.property_id, m.company_account_id, a.name, a.kind::text, p.name
  FROM partner_member m
  JOIN company_account a ON a.org_id = m.org_id AND a.property_id = m.property_id AND a.id = m.company_account_id
  JOIN property p ON p.org_id = m.org_id AND p.id = m.property_id
  JOIN organization o ON o.id = m.org_id
  WHERE m.user_id = p_user_id AND m.status = 'active' AND a.is_active AND p.is_active AND o.status <> 'deleted'
  ORDER BY p.name, a.name
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_partner_memberships(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stayflo_partner_memberships(text) TO stayflo_app;
