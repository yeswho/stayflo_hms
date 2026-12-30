CREATE TYPE "public"."event_meal_status" AS ENUM('pending', 'preparing', 'ready', 'served');--> statement-breakpoint
CREATE TABLE "event_attendee" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"organisation" text,
	"phone" text,
	"email" text,
	"sort" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "event_attendee_text" CHECK (length(trim("event_attendee"."name")) between 1 and 120 and ("event_attendee"."organisation" is null or length("event_attendee"."organisation") <= 120) and ("event_attendee"."phone" is null or length("event_attendee"."phone") <= 40) and ("event_attendee"."email" is null or length("event_attendee"."email") <= 254))
);
--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "group_block_id" uuid;--> statement-breakpoint
ALTER TABLE "event_meal" ADD COLUMN "status" "event_meal_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "event_meal" ADD COLUMN "preparing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_meal" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_meal" ADD COLUMN "served_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_meal" ADD COLUMN "served_by" text;--> statement-breakpoint
ALTER TABLE "event_attendee" ADD CONSTRAINT "event_attendee_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_attendee_event_idx" ON "event_attendee" USING btree ("event_id","sort");--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_group_block_fk" FOREIGN KEY ("org_id","property_id","group_block_id") REFERENCES "public"."group_block"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_group_block_unique" ON "event" USING btree ("group_block_id");--> statement-breakpoint
ALTER TABLE "event_meal" ADD CONSTRAINT "event_meal_status" CHECK (("event_meal"."status" = 'served') = ("event_meal"."served_at" is not null) and ("event_meal"."served_at" is null) = ("event_meal"."served_by" is null) and ("event_meal"."status" <> 'served' or "event_meal"."served_plates" is not null) and ("event_meal"."status" = 'pending' or "event_meal"."preparing_at" is not null) and ("event_meal"."status" not in ('ready', 'served') or "event_meal"."ready_at" is not null));