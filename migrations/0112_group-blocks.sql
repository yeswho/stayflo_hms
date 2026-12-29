CREATE TYPE "public"."group_block_status" AS ENUM('open', 'released');--> statement-breakpoint
CREATE TABLE "group_block" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"arrival" date NOT NULL,
	"departure" date NOT NULL,
	"release_date" date NOT NULL,
	"status" "group_block_status" DEFAULT 'open' NOT NULL,
	"released_at" timestamp with time zone,
	"folio_id" uuid NOT NULL,
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_block_org_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "group_block_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "group_block_folio_unique" UNIQUE("folio_id"),
	CONSTRAINT "group_block_dates" CHECK ("group_block"."departure" > "group_block"."arrival" and "group_block"."departure" - "group_block"."arrival" <= 60 and "group_block"."release_date" < "group_block"."arrival"),
	CONSTRAINT "group_block_name" CHECK (length(trim("group_block"."name")) between 2 and 120),
	CONSTRAINT "group_block_released" CHECK (("group_block"."status" = 'released') = ("group_block"."released_at" is not null)),
	CONSTRAINT "group_block_contact" CHECK (("group_block"."contact_name" is null or length("group_block"."contact_name") <= 120) and ("group_block"."contact_email" is null or length("group_block"."contact_email") <= 254) and ("group_block"."contact_phone" is null or length("group_block"."contact_phone") <= 40) and ("group_block"."notes" is null or length("group_block"."notes") <= 2000))
);
--> statement-breakpoint
CREATE TABLE "group_block_deposit" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"block_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"label" text,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_block_deposit_amount" CHECK ("group_block_deposit"."amount_minor" > 0),
	CONSTRAINT "group_block_deposit_label" CHECK ("group_block_deposit"."label" is null or length("group_block_deposit"."label") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "group_block_night" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"block_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"stay_date" date NOT NULL,
	"held" integer NOT NULL,
	"picked" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "group_block_night_block_id_room_type_id_stay_date_pk" PRIMARY KEY("block_id","room_type_id","stay_date"),
	CONSTRAINT "group_block_night_counts" CHECK ("group_block_night"."held" between 0 and 999 and "group_block_night"."picked" >= 0 and "group_block_night"."picked" <= "group_block_night"."held")
);
--> statement-breakpoint
CREATE TABLE "group_block_room" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"block_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"rate_minor" bigint NOT NULL,
	CONSTRAINT "group_block_room_block_id_room_type_id_pk" PRIMARY KEY("block_id","room_type_id"),
	CONSTRAINT "group_block_room_scope_unique" UNIQUE("org_id","property_id","block_id","room_type_id"),
	CONSTRAINT "group_block_room_rate" CHECK ("group_block_room"."rate_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "email_log" DROP CONSTRAINT "email_log_kind";--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "group_block_id" uuid;--> statement-breakpoint
ALTER TABLE "group_block" ADD CONSTRAINT "group_block_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_block" ADD CONSTRAINT "group_block_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_block_deposit" ADD CONSTRAINT "group_block_deposit_block_fk" FOREIGN KEY ("org_id","property_id","block_id") REFERENCES "public"."group_block"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_block_night" ADD CONSTRAINT "group_block_night_room_fk" FOREIGN KEY ("org_id","property_id","block_id","room_type_id") REFERENCES "public"."group_block_room"("org_id","property_id","block_id","room_type_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_block_room" ADD CONSTRAINT "group_block_room_block_fk" FOREIGN KEY ("org_id","property_id","block_id") REFERENCES "public"."group_block"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_block_room" ADD CONSTRAINT "group_block_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_block_property_arrival_idx" ON "group_block" USING btree ("property_id","arrival");--> statement-breakpoint
CREATE INDEX "group_block_open_release_idx" ON "group_block" USING btree ("release_date") WHERE "group_block"."status" = 'open';--> statement-breakpoint
CREATE INDEX "group_block_deposit_block_idx" ON "group_block_deposit" USING btree ("block_id","due_date");--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_group_block_fk" FOREIGN KEY ("org_id","property_id","group_block_id") REFERENCES "public"."group_block"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reservation_group_block_idx" ON "reservation" USING btree ("group_block_id") WHERE "reservation"."group_block_id" is not null;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_kind" CHECK ("email_log"."kind" in ('booking_confirmed', 'booking_modified', 'booking_cancelled', 'staff_alert', 'statement', 'deposit_reminder'));