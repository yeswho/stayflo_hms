-- Unit 15.6 (ADR-043, FR-28.6): shared event equipment. Property tenant data (rule 2, ADR-004), never seen by
-- partners (ADR-038). Items are deactivated, never deleted; a session's bookings are replaced with its sessions.
--> statement-breakpoint
ALTER TABLE equipment_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON equipment_item
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON equipment_item AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON equipment_item TO stayflo_app;
--> statement-breakpoint
ALTER TABLE event_session_equipment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON event_session_equipment
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
CREATE POLICY partner_scope ON event_session_equipment AS RESTRICTIVE
  USING (stayflo_partner_account() IS NULL) WITH CHECK (stayflo_partner_account() IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON event_session_equipment TO stayflo_app;
--> statement-breakpoint
-- Confirmed events never book more of a shared item than the property owns at the same time. The service
-- checks first and names the events; this is the backstop for two confirms that race. The item's row is
-- locked, so checks of one item run one at a time, and each statement after the lock sees what the other
-- transaction committed. The peak inside a session is at its start or at the start of another held session
-- that begins during it.
CREATE FUNCTION event_equipment_check(p_item uuid, p_session uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_during tstzrange;
  v_owned integer;
  v_peak integer;
BEGIN
  SELECT s.during INTO v_during FROM event_session s WHERE s.id = p_session AND s.blocks_venue;
  IF v_during IS NULL THEN
    RETURN;
  END IF;
  SELECT i.quantity INTO v_owned FROM equipment_item i WHERE i.id = p_item FOR UPDATE;
  SELECT max((
    SELECT coalesce(sum(b.quantity), 0)
    FROM event_session_equipment b
    JOIN event_session bs ON bs.id = b.session_id
    WHERE b.item_id = p_item AND bs.blocks_venue AND bs.during @> p.at
  )) INTO v_peak
  FROM (
    SELECT lower(v_during) AS at
    UNION
    SELECT lower(os.during)
    FROM event_session_equipment o
    JOIN event_session os ON os.id = o.session_id
    WHERE o.item_id = p_item AND os.blocks_venue AND os.during && v_during AND lower(os.during) > lower(v_during)
  ) p;
  IF v_peak > v_owned THEN
    RAISE EXCEPTION 'equipment item % would be booked % at once, more than the % owned', p_item, v_peak, v_owned
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_equipment_owned';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION event_session_equipment_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM event_equipment_check(NEW.item_id, NEW.session_id);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER event_session_equipment_owned
  AFTER INSERT OR UPDATE ON event_session_equipment
  FOR EACH ROW EXECUTE FUNCTION event_session_equipment_check();
--> statement-breakpoint
-- A session starting to hold its venue (its event confirmed) or moving: check each item it books, in item
-- order so two such transactions lock items in the same order.
CREATE FUNCTION event_session_held_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_item uuid;
BEGIN
  FOR v_item IN SELECT e.item_id FROM event_session_equipment e WHERE e.session_id = NEW.id ORDER BY e.item_id LOOP
    PERFORM event_equipment_check(v_item, NEW.id);
  END LOOP;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER event_session_equipment_held
  AFTER UPDATE OF blocks_venue, starts_at, ends_at ON event_session
  FOR EACH ROW WHEN (NEW.blocks_venue) EXECUTE FUNCTION event_session_held_check();
