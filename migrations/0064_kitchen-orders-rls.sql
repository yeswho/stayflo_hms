-- Kitchen orders (Unit 5.4, ADR-026): tenant tables with RLS. Nothing is deleted; delivered and cancelled
-- orders are final, and an order line changes only to record its posting, once.
ALTER TABLE kot_sequence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON kot_sequence
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON kot_sequence TO stayflo_app;
--> statement-breakpoint
ALTER TABLE kitchen_order ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON kitchen_order
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON kitchen_order TO stayflo_app;
--> statement-breakpoint
ALTER TABLE kitchen_order_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON kitchen_order_item
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON kitchen_order_item TO stayflo_app;
--> statement-breakpoint
-- A delivered or cancelled order is history: it can't change or be deleted, even by the owner.
CREATE OR REPLACE FUNCTION stayflo_guard_kitchen_order() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('delivered', 'cancelled') THEN
    RAISE EXCEPTION 'kitchen order % is %: % is not allowed', OLD.id, OLD.status, TG_OP USING ERRCODE = 'SF001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'kitchen order % can be cancelled, not deleted', OLD.id USING ERRCODE = 'SF001';
  END IF;
  IF (NEW.org_id, NEW.property_id, NEW.business_date, NEW.kot_no, NEW.room_id, NEW.reservation_id, NEW.source, NEW.guest_name, NEW.placed_by, NEW.placed_at)
     IS DISTINCT FROM (OLD.org_id, OLD.property_id, OLD.business_date, OLD.kot_no, OLD.room_id, OLD.reservation_id, OLD.source, OLD.guest_name, OLD.placed_by, OLD.placed_at) THEN
    RAISE EXCEPTION 'kitchen order % keeps its ticket, stay and origin', OLD.id USING ERRCODE = 'SF001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER kitchen_order_guard BEFORE UPDATE OR DELETE ON kitchen_order FOR EACH ROW EXECUTE FUNCTION stayflo_guard_kitchen_order();
--> statement-breakpoint
-- An order line is a snapshot: only posting_id may change, once, from null (as reservation_night).
CREATE OR REPLACE FUNCTION stayflo_guard_kitchen_order_item() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'kitchen order line % can''t be deleted', OLD.id USING ERRCODE = 'SF001';
  END IF;
  IF OLD.posting_id IS NOT NULL
     OR (NEW.org_id, NEW.property_id, NEW.order_id, NEW.menu_item_id, NEW.name, NEW.charge_code_id, NEW.unit_price_minor, NEW.currency, NEW.quantity, NEW.note)
        IS DISTINCT FROM (OLD.org_id, OLD.property_id, OLD.order_id, OLD.menu_item_id, OLD.name, OLD.charge_code_id, OLD.unit_price_minor, OLD.currency, OLD.quantity, OLD.note) THEN
    RAISE EXCEPTION 'kitchen order line % is a snapshot: only its posting is set, once', OLD.id USING ERRCODE = 'SF001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER kitchen_order_item_guard BEFORE UPDATE OR DELETE ON kitchen_order_item FOR EACH ROW EXECUTE FUNCTION stayflo_guard_kitchen_order_item();
