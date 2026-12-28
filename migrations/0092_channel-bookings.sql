CREATE TYPE "public"."channel_booking_kind" AS ENUM('new', 'modify', 'cancel');--> statement-breakpoint
CREATE TYPE "public"."channel_booking_status" AS ENUM('received', 'applied', 'needs_attention', 'superseded', 'rejected');--> statement-breakpoint
CREATE TABLE "channel_booking" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"booking_id" text NOT NULL,
	"revision_id" text NOT NULL,
	"kind" "channel_booking_kind",
	"ota_name" text,
	"ota_code" text,
	"guest_name" text,
	"arrival" date,
	"departure" date,
	"rooms" smallint,
	"amount_minor" bigint,
	"commission_minor" bigint,
	"currency" text,
	"received_at" timestamp with time zone NOT NULL,
	"payload_ciphertext" text NOT NULL,
	"payload_key_version" integer NOT NULL,
	"status" "channel_booking_status" DEFAULT 'received' NOT NULL,
	"reason" text,
	"detail" jsonb,
	"acked_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_booking_revision_unique" UNIQUE("connection_id","revision_id"),
	CONSTRAINT "channel_booking_ids" CHECK (length("channel_booking"."booking_id") between 1 and 100 and length("channel_booking"."revision_id") between 1 and 100),
	CONSTRAINT "channel_booking_amounts" CHECK (("channel_booking"."amount_minor" is null or "channel_booking"."amount_minor" >= 0) and ("channel_booking"."commission_minor" is null or "channel_booking"."commission_minor" >= 0)),
	CONSTRAINT "channel_booking_attention" CHECK (("channel_booking"."status" = 'needs_attention') <= ("channel_booking"."reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "channel_booking_room" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"booking_id" text NOT NULL,
	"room_key" text NOT NULL,
	"reservation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_booking_room_connection_id_booking_id_room_key_pk" PRIMARY KEY("connection_id","booking_id","room_key")
);
--> statement-breakpoint
ALTER TABLE "channel_connection" ADD COLUMN "webhook_id" text;--> statement-breakpoint
ALTER TABLE "channel_connection" ADD COLUMN "bookings_pulled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_booking" ADD CONSTRAINT "channel_booking_connection_fk" FOREIGN KEY ("org_id","property_id","connection_id") REFERENCES "public"."channel_connection"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_booking_room" ADD CONSTRAINT "channel_booking_room_connection_fk" FOREIGN KEY ("org_id","property_id","connection_id") REFERENCES "public"."channel_connection"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_booking_room" ADD CONSTRAINT "channel_booking_room_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_booking_queue_idx" ON "channel_booking" USING btree ("connection_id","status","received_at");--> statement-breakpoint
CREATE INDEX "channel_booking_booking_idx" ON "channel_booking" USING btree ("connection_id","booking_id","received_at");--> statement-breakpoint
CREATE INDEX "channel_booking_property_status_idx" ON "channel_booking" USING btree ("property_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_booking_room_reservation_unique" ON "channel_booking_room" USING btree ("reservation_id");