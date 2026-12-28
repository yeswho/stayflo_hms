ALTER TYPE "public"."payment_provider" ADD VALUE 'fake';--> statement-breakpoint
CREATE TABLE "email_log" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" text NOT NULL,
	"recipient" text NOT NULL,
	"language" text NOT NULL,
	"reservation_id" uuid,
	"provider" text NOT NULL,
	"provider_message_id" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_log_dedupe_unique" UNIQUE("org_id","dedupe_key"),
	CONSTRAINT "email_log_kind" CHECK ("email_log"."kind" in ('booking_confirmed', 'booking_modified', 'booking_cancelled', 'staff_alert')),
	CONSTRAINT "email_log_language" CHECK ("email_log"."language" in ('en', 'ne'))
);
--> statement-breakpoint
ALTER TABLE "payment_intent" ADD COLUMN "return_url" text;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "hold_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "contact_language" text;--> statement-breakpoint
ALTER TABLE "website" ADD COLUMN "pay_at_hotel" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_log_reservation_idx" ON "email_log" USING btree ("reservation_id");--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_contact_language" CHECK ("reservation"."contact_language" is null or "reservation"."contact_language" in ('en', 'ne'));--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_hold" CHECK ("reservation"."hold_expires_at" is null or ("reservation"."source" = 'direct' and "reservation"."status" in ('confirmed', 'cancelled')));