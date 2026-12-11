-- Import rollback (Unit 6.4, ARCHITECTURE §7.2): the app never deletes rooms, room types, guests,
-- reservations or menu entries, except to roll back an import. stayflo_app may delete from these tables,
-- but a RESTRICTIVE policy narrows DELETE to rows an import created (import_batch_id set) and to the rows
-- the create services made with them (a new room type's inventory nights, a new room's QR code, an imported
-- reservation's folio windows and room holds). Every other row stays undeletable, whatever the app asks.
-- FKs without cascade remain the backstop: a row still referenced can't go.
GRANT DELETE ON room_type TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON room_type AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON room TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON room AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON guest TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON guest AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON reservation TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON reservation AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON menu_category TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON menu_category AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON menu_item TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON menu_item AS RESTRICTIVE FOR DELETE USING (import_batch_id IS NOT NULL);
--> statement-breakpoint
GRANT DELETE ON room_type_inventory TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON room_type_inventory AS RESTRICTIVE FOR DELETE USING (EXISTS (SELECT 1 FROM room_type t WHERE t.org_id = room_type_inventory.org_id AND t.id = room_type_inventory.room_type_id AND t.import_batch_id IS NOT NULL));
--> statement-breakpoint
GRANT DELETE ON room_qr TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON room_qr AS RESTRICTIVE FOR DELETE USING (EXISTS (SELECT 1 FROM room r WHERE r.org_id = room_qr.org_id AND r.id = room_qr.room_id AND r.import_batch_id IS NOT NULL));
--> statement-breakpoint
GRANT DELETE ON room_assignment TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON room_assignment AS RESTRICTIVE FOR DELETE USING (reservation_id IS NOT NULL AND EXISTS (SELECT 1 FROM reservation r WHERE r.org_id = room_assignment.org_id AND r.id = room_assignment.reservation_id AND r.import_batch_id IS NOT NULL));
--> statement-breakpoint
GRANT DELETE ON folio TO stayflo_app;
--> statement-breakpoint
CREATE POLICY import_rollback_only ON folio AS RESTRICTIVE FOR DELETE USING (reservation_id IS NOT NULL AND EXISTS (SELECT 1 FROM reservation r WHERE r.org_id = folio.org_id AND r.id = folio.reservation_id AND r.import_batch_id IS NOT NULL));
