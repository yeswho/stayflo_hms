-- Unit 15.1 (ADR-043, FR-28.1): payables are property tenant data (rule 2, ADR-004); partners (ADR-038) never
-- see them. Vendors and TDS types are configuration (read, insert, update; never deleted). Bills, their lines,
-- payments, allocations, credit notes and cancellations are ledger: read and insert only, and the shared guard
-- refuses UPDATE and DELETE for every role (ADR-008).
ALTER TABLE vendor ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON vendor
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON vendor AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON vendor TO stayflo_app;
--> statement-breakpoint
ALTER TABLE tds_type ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON tds_type
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON tds_type AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tds_type TO stayflo_app;
--> statement-breakpoint
ALTER TABLE purchase_bill ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON purchase_bill
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON purchase_bill AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
ALTER TABLE purchase_bill_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON purchase_bill_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON purchase_bill_line AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
ALTER TABLE vendor_payment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON vendor_payment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON vendor_payment AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
ALTER TABLE ap_allocation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON ap_allocation
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON ap_allocation AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
ALTER TABLE vendor_credit ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON vendor_credit
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON vendor_credit AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
ALTER TABLE bill_cancellation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON bill_cancellation
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON bill_cancellation AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON purchase_bill, purchase_bill_line, vendor_payment, ap_allocation, vendor_credit, bill_cancellation TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER purchase_bill_append_only BEFORE UPDATE OR DELETE ON purchase_bill
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER purchase_bill_line_append_only BEFORE UPDATE OR DELETE ON purchase_bill_line
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER vendor_payment_append_only BEFORE UPDATE OR DELETE ON vendor_payment
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER ap_allocation_append_only BEFORE UPDATE OR DELETE ON ap_allocation
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER vendor_credit_append_only BEFORE UPDATE OR DELETE ON vendor_credit
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER bill_cancellation_append_only BEFORE UPDATE OR DELETE ON bill_cancellation
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Bills, payments, credits and cancellations belong to the property's open business day, like folio postings (ADR-018)
CREATE TRIGGER purchase_bill_business_date BEFORE INSERT ON purchase_bill
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER vendor_payment_business_date BEFORE INSERT ON vendor_payment
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER vendor_credit_business_date BEFORE INSERT ON vendor_credit
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER bill_cancellation_business_date BEFORE INSERT ON bill_cancellation
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
-- The accounting template's money-out additions for properties set up before Unit 15.1: Input VAT (GST input
-- credit in India, input tax elsewhere), Inventory, Accounts payable where it is missing, TDS payable and the
-- hotel expense accounts. Payables find 1200 and 2200 by code; a property that already uses one of these
-- codes keeps what it has (the service then names what is missing).
INSERT INTO account (org_id, property_id, code, name, type)
SELECT g.org_id, g.property_id, '1200',
  CASE p.country WHEN 'NP' THEN 'Input VAT' WHEN 'IN' THEN 'GST input credit' ELSE 'Input tax' END,
  'asset'
FROM account g
JOIN property p ON p.org_id = g.org_id AND p.id = g.property_id
WHERE g.system_key = 'guest_ledger'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO account (org_id, property_id, code, name, type)
SELECT g.org_id, g.property_id, a.code, a.name, a.type::account_type
FROM account g
CROSS JOIN (VALUES
  ('1300', 'Inventory', 'asset'),
  ('2200', 'Accounts payable', 'liability'),
  ('2300', 'TDS payable', 'liability'),
  ('5110', 'Cash over and short', 'expense'),
  ('5400', 'Food cost', 'expense'),
  ('5410', 'Beverage cost', 'expense'),
  ('5500', 'Guest and housekeeping supplies', 'expense'),
  ('5600', 'Utilities', 'expense'),
  ('5610', 'Fuel and gas', 'expense'),
  ('5700', 'Repairs and maintenance', 'expense'),
  ('5800', 'Salaries and wages', 'expense'),
  ('5900', 'Rent', 'expense'),
  ('5910', 'Marketing', 'expense'),
  ('5920', 'Office and administration', 'expense'),
  ('5990', 'Other expenses', 'expense')
) AS a(code, name, type)
WHERE g.system_key = 'guest_ledger'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Nepal's TDS types, as the template seeds them, for Nepal properties whose 2300 is a liability
INSERT INTO tds_type (org_id, property_id, name, rate_bps, account_id)
SELECT t.org_id, t.property_id, d.name, d.rate_bps, t.id
FROM account t
JOIN property p ON p.org_id = t.org_id AND p.id = t.property_id AND p.country = 'NP'
CROSS JOIN (VALUES
  ('Service fee (VAT-registered payee)', 150),
  ('Service fee (payee not VAT-registered)', 1500),
  ('House or building rent', 1000)
) AS d(name, rate_bps)
WHERE t.code = '2300' AND t.type = 'liability'
ON CONFLICT DO NOTHING;
