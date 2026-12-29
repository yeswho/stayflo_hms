CREATE TYPE "public"."fx_rate_source" AS ENUM('manual', 'nrb');--> statement-breakpoint
CREATE TABLE "fx_rate" (
	"org_id" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rate_date" date NOT NULL,
	"base_currency" char(3) NOT NULL,
	"quote_currency" char(3) NOT NULL,
	"rate" numeric(18, 8) NOT NULL,
	"source" "fx_rate_source" DEFAULT 'manual' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_rate_currency_format" CHECK ("fx_rate"."base_currency" ~ '^[A-Z]{3}$' and "fx_rate"."quote_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "fx_rate_pair" CHECK ("fx_rate"."base_currency" <> "fx_rate"."quote_currency"),
	CONSTRAINT "fx_rate_positive" CHECK ("fx_rate"."rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "group_setting" (
	"org_id" text PRIMARY KEY NOT NULL,
	"reporting_currency" char(3) NOT NULL,
	"nrb_feed" boolean DEFAULT false NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_setting_currency_format" CHECK ("group_setting"."reporting_currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "fx_rate" ADD CONSTRAINT "fx_rate_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_setting" ADD CONSTRAINT "group_setting_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fx_rate_day_pair_unique" ON "fx_rate" USING btree ("org_id","rate_date","base_currency","quote_currency");--> statement-breakpoint
CREATE INDEX "fx_rate_pair_idx" ON "fx_rate" USING btree ("org_id","base_currency","quote_currency","rate_date");