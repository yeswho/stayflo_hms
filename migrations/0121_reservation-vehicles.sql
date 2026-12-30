CREATE TYPE "public"."vehicle_kind" AS ENUM('car', 'motorbike', 'jeep_suv', 'van', 'bus', 'other');--> statement-breakpoint
CREATE TABLE "reservation_vehicle" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"plate" text NOT NULL,
	"plate_key" text NOT NULL,
	"kind" "vehicle_kind" DEFAULT 'car' NOT NULL,
	"note" text,
	"sort" smallint DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_vehicle_plate_unique" UNIQUE("reservation_id","plate_key"),
	CONSTRAINT "reservation_vehicle_plate" CHECK (length(trim("reservation_vehicle"."plate")) between 2 and 20 and length("reservation_vehicle"."plate_key") between 2 and 20 and "reservation_vehicle"."plate_key" !~ '[[:space:]-]'),
	CONSTRAINT "reservation_vehicle_note" CHECK ("reservation_vehicle"."note" is null or length("reservation_vehicle"."note") <= 100)
);
--> statement-breakpoint
ALTER TABLE "reservation_vehicle" ADD CONSTRAINT "reservation_vehicle_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reservation_vehicle_property_plate_idx" ON "reservation_vehicle" USING btree ("property_id","plate_key");