CREATE TYPE "public"."channel_connection_status" AS ENUM('draft', 'active', 'paused', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."channel_provider" AS ENUM('channex', 'fake');--> statement-breakpoint
CREATE TABLE "channel_connection" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "channel_provider" NOT NULL,
	"status" "channel_connection_status" DEFAULT 'draft' NOT NULL,
	"test_mode" boolean DEFAULT true NOT NULL,
	"partner_property_id" text NOT NULL,
	"partner_property_name" text,
	"last_checked_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"connected_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone,
	CONSTRAINT "channel_connection_org_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "channel_connection_fake_test_only" CHECK ("channel_connection"."provider" <> 'fake' or "channel_connection"."test_mode"),
	CONSTRAINT "channel_connection_partner_id" CHECK (length("channel_connection"."partner_property_id") between 1 and 100),
	CONSTRAINT "channel_connection_disconnected" CHECK (("channel_connection"."status" = 'disconnected') = ("channel_connection"."disconnected_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "channel_connection" ADD CONSTRAINT "channel_connection_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_connection_live_unique" ON "channel_connection" USING btree ("property_id","provider") WHERE "channel_connection"."status" <> 'disconnected';--> statement-breakpoint
CREATE INDEX "channel_connection_partner_idx" ON "channel_connection" USING btree ("provider","partner_property_id");