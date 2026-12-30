CREATE TYPE "public"."event_amount_kind" AS ENUM('percent', 'amount');--> statement-breakpoint
CREATE TYPE "public"."event_line_kind" AS ENUM('package', 'extra', 'other');--> statement-breakpoint
CREATE TYPE "public"."menu_category_kind" AS ENUM('room_service', 'catering');--> statement-breakpoint
ALTER TYPE "public"."posting_source" ADD VALUE 'event';--> statement-breakpoint
CREATE TABLE "event_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" "event_line_kind" NOT NULL,
	"description" text NOT NULL,
	"charge_code_id" uuid NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"dates" date[] DEFAULT '{}'::date[] NOT NULL,
	"discount_kind" "event_amount_kind",
	"discount_value" bigint,
	"discount_reason" text,
	"sort" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "event_line_amounts" CHECK ("event_line"."quantity" between 1 and 10000 and "event_line"."unit_price_minor" >= 0),
	CONSTRAINT "event_line_package" CHECK (("event_line"."kind" = 'package') = (cardinality("event_line"."dates") > 0)),
	CONSTRAINT "event_line_discount" CHECK (("event_line"."discount_kind" is null) = ("event_line"."discount_value" is null) and ("event_line"."discount_kind" is null) = ("event_line"."discount_reason" is null) and ("event_line"."discount_kind" is null or ("event_line"."discount_kind" = 'percent' and "event_line"."discount_value" between 1 and 10000) or ("event_line"."discount_kind" = 'amount' and "event_line"."discount_value" > 0))),
	CONSTRAINT "event_line_text" CHECK (length(trim("event_line"."description")) between 2 and 120 and ("event_line"."discount_reason" is null or length(trim("event_line"."discount_reason")) between 2 and 200))
);
--> statement-breakpoint
CREATE TABLE "event_meal" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_day_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"charge_code_id" uuid NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"serve_at" timestamp with time zone NOT NULL,
	"planned_plates" integer NOT NULL,
	"served_plates" integer,
	"note" text,
	"sort" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "event_meal_plates" CHECK ("event_meal"."planned_plates" between 0 and 10000 and ("event_meal"."served_plates" is null or "event_meal"."served_plates" between 0 and 10000)),
	CONSTRAINT "event_meal_price" CHECK ("event_meal"."unit_price_minor" >= 0),
	CONSTRAINT "event_meal_text" CHECK (length(trim("event_meal"."name")) between 1 and 80 and ("event_meal"."note" is null or length("event_meal"."note") <= 300))
);
--> statement-breakpoint
CREATE TABLE "event_setting" (
	"org_id" text NOT NULL,
	"property_id" uuid PRIMARY KEY NOT NULL,
	"discount_limit_bps" integer DEFAULT 1000 NOT NULL,
	"free_cancel_days" smallint DEFAULT 7 NOT NULL,
	"cancel_fee_kind" "event_amount_kind" DEFAULT 'percent' NOT NULL,
	"cancel_fee_value" bigint DEFAULT 2500 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_setting_values" CHECK ("event_setting"."discount_limit_bps" between 0 and 10000 and "event_setting"."free_cancel_days" between 0 and 365 and "event_setting"."cancel_fee_value" >= 0 and ("event_setting"."cancel_fee_kind" = 'amount' or "event_setting"."cancel_fee_value" <= 10000))
);
--> statement-breakpoint
ALTER TABLE "charge_code" DROP CONSTRAINT "charge_code_system_key";--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "folio_id" uuid;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "discount_kind" "event_amount_kind";--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "discount_value" bigint;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "discount_reason" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "free_cancel_until" date;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "cancel_fee_kind" "event_amount_kind" DEFAULT 'percent' NOT NULL;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "cancel_fee_value" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "cancel_fee_waived_reason" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "closed_by" text;--> statement-breakpoint
ALTER TABLE "menu_category" ADD COLUMN "kind" "menu_category_kind" DEFAULT 'room_service' NOT NULL;--> statement-breakpoint
ALTER TABLE "event_line" ADD CONSTRAINT "event_line_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_line" ADD CONSTRAINT "event_line_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_meal" ADD CONSTRAINT "event_meal_day_fk" FOREIGN KEY ("org_id","property_id","event_day_id") REFERENCES "public"."event_day"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_meal" ADD CONSTRAINT "event_meal_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_meal" ADD CONSTRAINT "event_meal_item_fk" FOREIGN KEY ("org_id","property_id","menu_item_id") REFERENCES "public"."menu_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_meal" ADD CONSTRAINT "event_meal_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_setting" ADD CONSTRAINT "event_setting_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_line_event_idx" ON "event_line" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_meal_event_idx" ON "event_meal" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_meal_property_serve_idx" ON "event_meal" USING btree ("property_id","serve_at");--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_folio_unique" ON "event" USING btree ("folio_id");--> statement-breakpoint
CREATE UNIQUE INDEX "folio_posting_event_unique" ON "folio_posting" USING btree ("source_ref") WHERE "folio_posting"."source_ref" like 'event:%' and "folio_posting"."parent_posting_id" is null and "folio_posting"."reverses_posting_id" is null;--> statement-breakpoint
ALTER TABLE "charge_code" ADD CONSTRAINT "charge_code_system_key" CHECK ("charge_code"."system_key" in ('room', 'cancellation_fee', 'event_hall', 'event_package', 'event_extra', 'event_cancellation_fee'));--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_discount" CHECK (("event"."discount_kind" is null) = ("event"."discount_value" is null) and ("event"."discount_kind" is null) = ("event"."discount_reason" is null) and ("event"."discount_kind" is null or ("event"."discount_kind" = 'percent' and "event"."discount_value" between 1 and 10000) or ("event"."discount_kind" = 'amount' and "event"."discount_value" > 0)) and ("event"."discount_reason" is null or length(trim("event"."discount_reason")) between 2 and 200));--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_cancel_fee" CHECK ("event"."cancel_fee_value" >= 0 and ("event"."cancel_fee_kind" = 'amount' or "event"."cancel_fee_value" <= 10000) and ("event"."cancel_fee_waived_reason" is null or ("event"."status" = 'cancelled' and length(trim("event"."cancel_fee_waived_reason")) between 2 and 200)));--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_closed" CHECK (("event"."closed_at" is null) = ("event"."closed_by" is null) and ("event"."closed_at" is null) = ("event"."status" <> 'completed'));