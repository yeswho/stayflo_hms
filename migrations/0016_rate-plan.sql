CREATE TYPE "public"."rate_derivation" AS ENUM('none', 'percent', 'amount');--> statement-breakpoint
CREATE TYPE "public"."meal_plan" AS ENUM('EP', 'CP', 'MAP', 'AP');--> statement-breakpoint
CREATE TABLE "rate_plan" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"derivation" "rate_derivation" DEFAULT 'none' NOT NULL,
	"derivation_value" bigint DEFAULT 0 NOT NULL,
	"meal_plan" "meal_plan" DEFAULT 'EP' NOT NULL,
	"cancellation_policy" jsonb NOT NULL,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_plan_property_id_code_unique" UNIQUE("property_id","code"),
	CONSTRAINT "rate_plan_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "rate_plan_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "rate_plan_code_format" CHECK ("rate_plan"."code" ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'),
	CONSTRAINT "rate_plan_not_own_parent" CHECK ("rate_plan"."parent_id" is distinct from "rate_plan"."id"),
	CONSTRAINT "rate_plan_derivation" CHECK (
      ("rate_plan"."parent_id" is null) = ("rate_plan"."derivation" = 'none')
      and ("rate_plan"."derivation" <> 'none' or "rate_plan"."derivation_value" = 0)
      and ("rate_plan"."derivation" <> 'percent' or "rate_plan"."derivation_value" between -9999 and 10000))
);
--> statement-breakpoint
ALTER TABLE "rate_plan" ADD CONSTRAINT "rate_plan_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_plan" ADD CONSTRAINT "rate_plan_parent_fk" FOREIGN KEY ("org_id","property_id","parent_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rate_plan_parent_id_idx" ON "rate_plan" USING btree ("parent_id");