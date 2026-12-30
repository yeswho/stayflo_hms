CREATE TYPE "public"."venue_category" AS ENUM('banquet_hall', 'conference_hall', 'meeting_room', 'outdoor', 'other');--> statement-breakpoint
CREATE TABLE "venue_equipment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"preset" text,
	"name" text,
	"quantity" smallint DEFAULT 1 NOT NULL,
	"sort" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_equipment_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "venue_equipment_what" CHECK (("venue_equipment"."preset" is null) <> ("venue_equipment"."name" is null) and ("venue_equipment"."preset" is null or "venue_equipment"."preset" ~ '^[a-z_]{2,40}$') and ("venue_equipment"."name" is null or length(trim("venue_equipment"."name")) between 2 and 60)),
	CONSTRAINT "venue_equipment_quantity" CHECK ("venue_equipment"."quantity" between 1 and 999)
);
--> statement-breakpoint
ALTER TABLE "maintenance_ticket" DROP CONSTRAINT "maintenance_ticket_target";--> statement-breakpoint
ALTER TABLE "venue" ADD COLUMN "category" "venue_category" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD COLUMN "venue_equipment_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_equipment" ADD CONSTRAINT "venue_equipment_venue_fk" FOREIGN KEY ("org_id","property_id","venue_id") REFERENCES "public"."venue"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_equipment_venue_idx" ON "venue_equipment" USING btree ("venue_id","sort");--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_venue_fk" FOREIGN KEY ("org_id","property_id","venue_id") REFERENCES "public"."venue"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_ticket_venue_idx" ON "maintenance_ticket" USING btree ("venue_id") WHERE "maintenance_ticket"."venue_id" is not null;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_venue_item" CHECK ("maintenance_ticket"."venue_equipment_id" is null or "maintenance_ticket"."venue_id" is not null);--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_target" CHECK ("maintenance_ticket"."room_id" is not null or "maintenance_ticket"."asset" is not null or "maintenance_ticket"."venue_id" is not null);