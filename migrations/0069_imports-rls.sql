-- Imports (Unit 6.1, ARCHITECTURE §6.3, §7.2): tenant isolation. A batch is never deleted: it is the record of
-- what was imported, by whom, and what a rollback removes. Its staged rows are working data: a re-parse
-- replaces them, so import_row may be deleted.
ALTER TABLE import_batch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON import_batch
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON import_batch TO stayflo_app;
--> statement-breakpoint
ALTER TABLE import_row ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON import_row
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON import_row TO stayflo_app;
--> statement-breakpoint
-- One batch in progress per (property, entity); guests (no property) count as one slot per org. Finished,
-- failed and discarded batches don't hold the slot. A race between two uploads ends in 23505 → CONFLICT.
CREATE UNIQUE INDEX import_batch_active_unique ON import_batch (org_id, entity, coalesce(property_id::text, ''))
  WHERE status NOT IN ('committed', 'rolled_back', 'failed', 'discarded');
