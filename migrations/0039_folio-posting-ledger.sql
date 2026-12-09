-- folio_posting (Unit 4.2, ADR-008): the append-only ledger.
ALTER TABLE folio_posting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON folio_posting
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
-- Insert and read only. The one column the app may write afterwards is journal_entry_id (night audit, once).
GRANT SELECT, INSERT ON folio_posting TO stayflo_app;
--> statement-breakpoint
GRANT UPDATE (journal_entry_id) ON folio_posting TO stayflo_app;
--> statement-breakpoint
-- Append-only, for every role (the owner too): no DELETE, and no UPDATE except journal_entry_id null → set.
CREATE OR REPLACE FUNCTION stayflo_guard_posting() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'folio_posting is append-only: reverse the posting instead' USING ERRCODE = '55000';
  END IF;
  IF OLD.journal_entry_id IS NOT NULL
    OR NEW.journal_entry_id IS NULL
    OR (to_jsonb(NEW) - 'journal_entry_id') IS DISTINCT FROM (to_jsonb(OLD) - 'journal_entry_id') THEN
    RAISE EXCEPTION 'folio_posting is append-only: reverse the posting instead' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER folio_posting_append_only BEFORE UPDATE OR DELETE ON folio_posting
  FOR EACH ROW EXECUTE FUNCTION stayflo_guard_posting();
--> statement-breakpoint
-- Postings belong to the property's open business day: business_date must be the current one (ADR-008).
-- SECURITY DEFINER so the check reads the property row whatever the caller's RLS context.
CREATE OR REPLACE FUNCTION stayflo_posting_business_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_date_of_property date;
BEGIN
  SELECT current_business_date INTO current_date_of_property FROM property WHERE id = NEW.property_id;
  IF current_date_of_property IS DISTINCT FROM NEW.business_date THEN
    RAISE EXCEPTION 'A posting is made on the business date % (got %)', current_date_of_property, NEW.business_date USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER folio_posting_business_date BEFORE INSERT ON folio_posting
  FOR EACH ROW EXECUTE FUNCTION stayflo_posting_business_date();
--> statement-breakpoint
-- Properties seeded in Unit 4.1 get the cancellation fee charge code the template now has (VAT only,
-- to "Other revenue" when that account is there, else room revenue).
INSERT INTO charge_code (org_id, property_id, code, name, category, revenue_account_id, system_key)
SELECT room.org_id, room.property_id, 'CXL', 'Cancellation fee', 'misc',
  coalesce((SELECT a.id FROM account a WHERE a.property_id = room.property_id AND a.code = '4300' AND a.type = 'revenue' AND a.is_active), room.revenue_account_id),
  'cancellation_fee'
FROM charge_code room
WHERE room.system_key = 'room'
  AND NOT EXISTS (SELECT 1 FROM charge_code c WHERE c.property_id = room.property_id AND (c.code = 'CXL' OR c.system_key = 'cancellation_fee'));
--> statement-breakpoint
INSERT INTO tax_rule (org_id, property_id, charge_code_id, tax_code_id)
SELECT c.org_id, c.property_id, c.id, t.id
FROM charge_code c
JOIN tax_code t ON t.property_id = c.property_id AND t.code = 'VAT'
WHERE c.system_key = 'cancellation_fee'
  AND NOT EXISTS (SELECT 1 FROM tax_rule r WHERE r.charge_code_id = c.id);
