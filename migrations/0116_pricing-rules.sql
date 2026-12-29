CREATE TYPE "public"."pricing_rule_kind" AS ENUM('occupancy', 'lead_time');--> statement-breakpoint
CREATE TABLE "pricing_rule" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"room_type_id" uuid,
	"name" text NOT NULL,
	"kind" "pricing_rule_kind" NOT NULL,
	"min_value" integer,
	"max_value" integer,
	"adjustment_bps" integer NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rule_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "pricing_rule_name" CHECK (length("pricing_rule"."name") between 1 and 80),
	CONSTRAINT "pricing_rule_bounds" CHECK (
      ("pricing_rule"."min_value" is not null or "pricing_rule"."max_value" is not null)
      and ("pricing_rule"."min_value" is null or "pricing_rule"."max_value" is null or "pricing_rule"."min_value" <= "pricing_rule"."max_value")
      and ("pricing_rule"."kind" <> 'occupancy' or (coalesce("pricing_rule"."min_value", 0) between 0 and 10000 and coalesce("pricing_rule"."max_value", 0) between 0 and 10000))
      and ("pricing_rule"."kind" <> 'lead_time' or (coalesce("pricing_rule"."min_value", 0) between 0 and 730 and coalesce("pricing_rule"."max_value", 0) between 0 and 730))),
	CONSTRAINT "pricing_rule_adjustment" CHECK ("pricing_rule"."adjustment_bps" between -9000 and 10000 and "pricing_rule"."adjustment_bps" <> 0)
);
--> statement-breakpoint
ALTER TABLE "rate_plan" ADD COLUMN "pricing_floor_bps" integer;--> statement-breakpoint
ALTER TABLE "rate_plan" ADD COLUMN "pricing_ceiling_bps" integer;--> statement-breakpoint
ALTER TABLE "rate_price" ADD COLUMN "base_amount_minor" bigint;--> statement-breakpoint
ALTER TABLE "rate_price" ADD COLUMN "rule_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_price" ADD COLUMN "locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pricing_rule_plan_idx" ON "pricing_rule" USING btree ("rate_plan_id");--> statement-breakpoint
ALTER TABLE "rate_plan" ADD CONSTRAINT "rate_plan_pricing_limits" CHECK (
      ("rate_plan"."pricing_floor_bps" is null or "rate_plan"."pricing_floor_bps" between -9000 and 0)
      and ("rate_plan"."pricing_ceiling_bps" is null or "rate_plan"."pricing_ceiling_bps" between 0 and 10000));--> statement-breakpoint
ALTER TABLE "rate_price" ADD CONSTRAINT "rate_price_rule" CHECK (
      ("rate_price"."rule_bps" = 0) = ("rate_price"."base_amount_minor" is null)
      and ("rate_price"."base_amount_minor" is null or "rate_price"."base_amount_minor" > 0)
      and not ("rate_price"."locked" and "rate_price"."rule_bps" <> 0));