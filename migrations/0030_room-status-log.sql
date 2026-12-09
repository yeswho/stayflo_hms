CREATE TYPE "public"."room_status_field" AS ENUM('hk_status');--> statement-breakpoint
CREATE TABLE "room_status_log" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"field" "room_status_field" NOT NULL,
	"from" text NOT NULL,
	"to" text NOT NULL,
	"by" text NOT NULL,
	"source" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_status_log_changed" CHECK ("room_status_log"."from" <> "room_status_log"."to")
);
--> statement-breakpoint
ALTER TABLE "room_status_log" ADD CONSTRAINT "room_status_log_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_status_log_room_at_idx" ON "room_status_log" USING btree ("room_id","at");--> statement-breakpoint
CREATE INDEX "room_status_log_property_at_idx" ON "room_status_log" USING btree ("property_id","at");