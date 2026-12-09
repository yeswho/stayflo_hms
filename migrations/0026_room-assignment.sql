CREATE TYPE "public"."room_assignment_kind" AS ENUM('reservation', 'block');--> statement-breakpoint
CREATE TYPE "public"."room_block_type" AS ENUM('out_of_order', 'out_of_service');--> statement-breakpoint
CREATE TABLE "room_assignment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"kind" "room_assignment_kind" NOT NULL,
	"reservation_id" uuid,
	"block_type" "room_block_type",
	"block_reason" text,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"stay" daterange GENERATED ALWAYS AS (daterange(start_date, end_date, '[)')) STORED,
	"released_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_assignment_dates" CHECK ("room_assignment"."end_date" > "room_assignment"."start_date"),
	CONSTRAINT "room_assignment_kind" CHECK (("room_assignment"."kind" = 'reservation') = ("room_assignment"."reservation_id" is not null) and ("room_assignment"."kind" = 'block') = ("room_assignment"."block_type" is not null)),
	CONSTRAINT "room_assignment_reason" CHECK ("room_assignment"."kind" = 'reservation' or length(trim("room_assignment"."block_reason")) >= 3)
);
--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_org_property_id_unique" UNIQUE("org_id","property_id","id");
--> statement-breakpoint
ALTER TABLE "room_assignment" ADD CONSTRAINT "room_assignment_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_assignment" ADD CONSTRAINT "room_assignment_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_assignment" ADD CONSTRAINT "room_assignment_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_assignment_reservation_idx" ON "room_assignment" USING btree ("reservation_id");