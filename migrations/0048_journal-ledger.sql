-- journal_entry and journal_line (Unit 4.7, ADR-008, FR-12.3): the append-only double-entry journal.
ALTER TABLE journal_entry ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON journal_entry
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
ALTER TABLE journal_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON journal_line
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
-- Insert and read only: a mistake is corrected by a reversing entry, never by an edit.
GRANT SELECT, INSERT ON journal_entry, journal_line TO stayflo_app;
--> statement-breakpoint
CREATE TRIGGER journal_entry_append_only BEFORE UPDATE OR DELETE ON journal_entry
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER journal_line_append_only BEFORE UPDATE OR DELETE ON journal_line
  FOR EACH ROW EXECUTE FUNCTION stayflo_reject_mutation();
--> statement-breakpoint
-- Every entry balances, and has lines, when its transaction commits (deferred: lines are inserted after
-- the entry, one statement at a time). SECURITY DEFINER so the sums see every line whatever the caller's
-- RLS context.
CREATE OR REPLACE FUNCTION stayflo_journal_balanced() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  entry uuid;
  lines integer;
  debits numeric;
  credits numeric;
BEGIN
  -- Separate branches: a record field is resolved when its expression is first planned
  IF TG_TABLE_NAME = 'journal_entry' THEN
    entry := NEW.id;
  ELSE
    entry := NEW.entry_id;
  END IF;
  SELECT count(*), coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0)
    INTO lines, debits, credits
    FROM journal_line WHERE entry_id = entry;
  IF lines = 0 THEN
    RAISE EXCEPTION 'Journal entry % has no lines', entry USING ERRCODE = '23514';
  END IF;
  IF debits <> credits THEN
    RAISE EXCEPTION 'Journal entry % does not balance: debits %, credits %', entry, debits, credits USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entry_balanced AFTER INSERT ON journal_entry
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stayflo_journal_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON journal_line
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stayflo_journal_balanced();
