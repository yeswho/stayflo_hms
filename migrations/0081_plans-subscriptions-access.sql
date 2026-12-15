-- Plans and subscriptions (Unit 7.1, FR-16.1–16.3, ADR-016).
--
-- plan is the platform's public catalogue: no tenant column, no RLS, read-only for stayflo_app. Prices are
-- monthly, in paisa (NPR minor units); a null limit means none. Limits count active properties and active
-- rooms across the whole group.
INSERT INTO plan (code, name, max_properties, max_rooms, price_minor, currency, sort) VALUES
  ('starter', 'Starter', 1, 20, 250000, 'NPR', 1),
  ('professional', 'Professional', 3, 150, 750000, 'NPR', 2),
  ('group', 'Group', NULL, NULL, 2000000, 'NPR', 3)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
GRANT SELECT ON plan TO stayflo_app;
--> statement-breakpoint
-- subscription is tenant data the tenant may only read: changing a plan or a status is the platform's
-- (withSystem, Unit 7.3), so a group can never upgrade itself.
ALTER TABLE subscription ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON subscription
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT ON subscription TO stayflo_app;
--> statement-breakpoint
-- Every new group starts a 30-day trial of Professional, whichever path inserts its organization row: the
-- Clerk webhook, the admin re-sync, or property creation's placeholder (which runs as stayflo_app, hence
-- SECURITY DEFINER: the app role itself has no INSERT on subscription).
CREATE OR REPLACE FUNCTION stayflo_start_trial() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO subscription (org_id, plan_code, status, current_period_end)
  VALUES (NEW.id, 'professional', 'trialing', now() + interval '30 days')
  ON CONFLICT (org_id) DO NOTHING;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION stayflo_start_trial() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER organization_start_trial AFTER INSERT ON organization
  FOR EACH ROW EXECUTE FUNCTION stayflo_start_trial();
--> statement-breakpoint
-- Groups that exist already start the same trial today
INSERT INTO subscription (org_id, plan_code, status, current_period_end)
SELECT id, 'professional', 'trialing', now() + interval '30 days' FROM organization
ON CONFLICT (org_id) DO NOTHING;
