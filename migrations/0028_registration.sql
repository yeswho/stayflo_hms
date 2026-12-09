CREATE TABLE "registration" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"guest_ids" uuid[] NOT NULL,
	"purpose_of_visit" text,
	"arrived_from" text,
	"next_destination" text,
	"signed_at" timestamp with time zone,
	"id_scan_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_reservation_unique" UNIQUE("reservation_id"),
	CONSTRAINT "registration_guests" CHECK (cardinality("registration"."guest_ids") between 1 and 20),
	CONSTRAINT "registration_scans" CHECK (cardinality("registration"."id_scan_keys") <= 4)
);
--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "checked_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "checked_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "registration" ADD CONSTRAINT "registration_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_checked_in" CHECK (("reservation"."status" in ('checked_in', 'checked_out')) = ("reservation"."checked_in_at" is not null));--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_checked_out" CHECK (("reservation"."status" = 'checked_out') = ("reservation"."checked_out_at" is not null));