CREATE TABLE "channel_mapping" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"channel_room_code" text NOT NULL,
	"channel_rate_code" text,
	"room_type_id" uuid NOT NULL,
	"rate_plan_id" uuid,
	"occupancy" smallint,
	"markup_bps" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_mapping_kind" CHECK (
      ("channel_mapping"."channel_rate_code" is null) = ("channel_mapping"."rate_plan_id" is null)
      and ("channel_mapping"."channel_rate_code" is null) = ("channel_mapping"."occupancy" is null)
      and ("channel_mapping"."channel_rate_code" is not null or "channel_mapping"."markup_bps" = 0)),
	CONSTRAINT "channel_mapping_occupancy" CHECK ("channel_mapping"."occupancy" is null or "channel_mapping"."occupancy" between 1 and 20),
	CONSTRAINT "channel_mapping_markup" CHECK ("channel_mapping"."markup_bps" between -5000 and 10000),
	CONSTRAINT "channel_mapping_codes" CHECK (length("channel_mapping"."channel_room_code") between 1 and 100 and ("channel_mapping"."channel_rate_code" is null or length("channel_mapping"."channel_rate_code") between 1 and 100))
);
--> statement-breakpoint
ALTER TABLE "channel_connection" ADD COLUMN "catalog" jsonb;--> statement-breakpoint
ALTER TABLE "channel_connection" ADD COLUMN "catalog_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_mapping" ADD CONSTRAINT "channel_mapping_connection_fk" FOREIGN KEY ("org_id","property_id","connection_id") REFERENCES "public"."channel_connection"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mapping" ADD CONSTRAINT "channel_mapping_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mapping" ADD CONSTRAINT "channel_mapping_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_mapping_room_unique" ON "channel_mapping" USING btree ("connection_id","channel_room_code") WHERE "channel_mapping"."channel_rate_code" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_mapping_room_type_unique" ON "channel_mapping" USING btree ("connection_id","room_type_id") WHERE "channel_mapping"."channel_rate_code" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_mapping_rate_unique" ON "channel_mapping" USING btree ("connection_id","channel_rate_code") WHERE "channel_mapping"."channel_rate_code" is not null;--> statement-breakpoint
ALTER TABLE "channel_connection" ADD CONSTRAINT "channel_connection_catalog" CHECK (("channel_connection"."catalog" is null) = ("channel_connection"."catalog_fetched_at" is null));