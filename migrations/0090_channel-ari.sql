CREATE TABLE "channel_ari_dirty" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"rate_plan_id" uuid,
	"stay_date" date NOT NULL,
	"dirty_since" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "channel_ari_dirty_key" UNIQUE NULLS NOT DISTINCT("connection_id","room_type_id","rate_plan_id","stay_date")
);
--> statement-breakpoint
CREATE TABLE "channel_sync_log" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"dirty_rows" integer NOT NULL,
	"items" integer NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"rejections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	CONSTRAINT "channel_sync_log_counts" CHECK ("channel_sync_log"."dirty_rows" >= 0 and "channel_sync_log"."items" >= 0 and "channel_sync_log"."rejected" between 0 and "channel_sync_log"."items" and "channel_sync_log"."duration_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "channel_ari_dirty" ADD CONSTRAINT "channel_ari_dirty_connection_fk" FOREIGN KEY ("org_id","property_id","connection_id") REFERENCES "public"."channel_connection"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_ari_dirty" ADD CONSTRAINT "channel_ari_dirty_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_ari_dirty" ADD CONSTRAINT "channel_ari_dirty_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_sync_log" ADD CONSTRAINT "channel_sync_log_connection_fk" FOREIGN KEY ("org_id","property_id","connection_id") REFERENCES "public"."channel_connection"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_sync_log_connection_idx" ON "channel_sync_log" USING btree ("connection_id","started_at");--> statement-breakpoint
CREATE INDEX "channel_sync_log_started_idx" ON "channel_sync_log" USING btree ("started_at");