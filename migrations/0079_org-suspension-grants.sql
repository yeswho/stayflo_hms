-- Suspension is the platform's (ARCHITECTURE §8.4): a hotel group must not lift its own. The app role kept a
-- table-wide UPDATE on organization for branding; narrow it to the columns a tenant may edit. INSERT stays
-- table-wide (Drizzle names every column, with DEFAULT, in an insert): property creation's placeholder row
-- conflicts away whenever the row exists, so it can't overwrite a status.
REVOKE UPDATE ON organization FROM stayflo_app;
--> statement-breakpoint
GRANT UPDATE (name, branding, updated_at) ON organization TO stayflo_app;
