-- Plan prices outside Nepal (Unit 12.4, ADR-040). Groups in India subscribe in INR, others in USD, through
-- StayFlo's Stripe account. Placeholder prices to be confirmed before launch; NPR stays plan.price_minor.
INSERT INTO plan_price (plan_code, currency, price_minor) VALUES
  ('starter', 'INR', 199900),
  ('professional', 'INR', 599900),
  ('group', 'INR', 1499900),
  ('starter', 'USD', 2900),
  ('professional', 'USD', 7900),
  ('group', 'USD', 19900)
ON CONFLICT (plan_code, currency) DO NOTHING;
--> statement-breakpoint
-- A platform catalogue like plan: no RLS, readable by every group (the billing page compares plans)
GRANT SELECT ON plan_price TO stayflo_app;
