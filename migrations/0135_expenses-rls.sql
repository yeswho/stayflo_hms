-- Unit 15.2 (ADR-043, FR-28.2): expense categories and payables settings are configuration (read, insert,
-- update; never deleted); expenses, their decisions and reversals are ledger (read and insert; the shared
-- guard refuses UPDATE and DELETE). All property tenant data (rule 2, ADR-004), never seen by partners (ADR-038).
ALTER TABLE expense_category ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON expense_category
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON expense_category AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON expense_category TO stayflo_app;
--> statement-breakpoint
ALTER TABLE payables_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON payables_setting
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON payables_setting AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payables_setting TO stayflo_app;
--> statement-breakpoint
ALTER TABLE expense ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON expense
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON expense AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON expense TO stayflo_app;
--> statement-breakpoint
ALTER TABLE expense_decision ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON expense_decision
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON expense_decision AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON expense_decision TO stayflo_app;
--> statement-breakpoint
ALTER TABLE expense_reversal ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON expense_reversal
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON expense_reversal AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON expense_reversal TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER expense_append_only BEFORE UPDATE OR DELETE ON expense
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER expense_decision_append_only BEFORE UPDATE OR DELETE ON expense_decision
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER expense_reversal_append_only BEFORE UPDATE OR DELETE ON expense_reversal
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Recorded, decided and reversed on the property's open business day, like folio postings (ADR-018)
CREATE TRIGGER expense_business_date BEFORE INSERT ON expense
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER expense_decision_business_date BEFORE INSERT ON expense_decision
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
CREATE TRIGGER expense_reversal_business_date BEFORE INSERT ON expense_reversal
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
-- The template's expense categories for properties set up before Unit 15.2, each on its account where the
-- property has that code as an expense account. A name the property already uses is kept.
INSERT INTO expense_category (org_id, property_id, name, name_ne, account_id, sort_order)
SELECT a.org_id, a.property_id, c.name, c.name_ne, a.id, c.sort_order
FROM account a
JOIN (VALUES
  ('Groceries and vegetables', 'किराना र तरकारी', '5400', 10),
  ('Drinks', 'पेय पदार्थ', '5410', 20),
  ('Guest and cleaning supplies', 'पाहुना र सरसफाइ सामग्री', '5500', 30),
  ('Electricity and water', 'बिजुली र पानी', '5600', 40),
  ('Fuel and gas', 'इन्धन र ग्यास', '5610', 50),
  ('Repairs and maintenance', 'मर्मत सम्भार', '5700', 60),
  ('Salaries and wages', 'तलब र ज्याला', '5800', 70),
  ('Rent', 'भाडा', '5900', 80),
  ('Marketing', 'बजारीकरण', '5910', 90),
  ('Office and stationery', 'कार्यालय र मसलन्द', '5920', 100),
  ('Transport and taxi', 'यातायात र ट्याक्सी', '5990', 110),
  ('Other', 'अन्य', '5990', 120)
) AS c(name, name_ne, code, sort_order) ON c.code = a.code
WHERE a.type = 'expense'
ON CONFLICT DO NOTHING;
