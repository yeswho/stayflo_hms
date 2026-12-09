CREATE TYPE "public"."account_system_key" AS ENUM('guest_ledger', 'city_ledger', 'advance_deposits', 'cash', 'bank', 'card_clearing', 'wallet_clearing', 'rounding');--> statement-breakpoint
CREATE TYPE "public"."account_type" AS ENUM('asset', 'liability', 'equity', 'revenue', 'expense');--> statement-breakpoint
CREATE TYPE "public"."charge_category" AS ENUM('room', 'fnb', 'misc', 'service_charge', 'tax', 'payment');--> statement-breakpoint
CREATE TYPE "public"."charge_system_key" AS ENUM('room');--> statement-breakpoint
CREATE TYPE "public"."tax_kind" AS ENUM('percent', 'fixed_per_night', 'fixed_per_person');--> statement-breakpoint
CREATE TABLE "account" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" "account_type" NOT NULL,
	"system_key" "account_system_key",
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_property_code_unique" UNIQUE("property_id","code"),
	CONSTRAINT "account_property_system_key_unique" UNIQUE("property_id","system_key"),
	CONSTRAINT "account_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "account_code" CHECK ("account"."code" ~ '^[0-9A-Z][0-9A-Z.-]{0,15}$'),
	CONSTRAINT "account_name" CHECK (length(trim("account"."name")) between 2 and 80),
	CONSTRAINT "account_system_active" CHECK ("account"."system_key" is null or "account"."is_active")
);
--> statement-breakpoint
CREATE TABLE "charge_code" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"category" charge_category NOT NULL,
	"revenue_account_id" uuid NOT NULL,
	"system_key" charge_system_key,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "charge_code_property_code_unique" UNIQUE("property_id","code"),
	CONSTRAINT "charge_code_property_system_key_unique" UNIQUE("property_id","system_key"),
	CONSTRAINT "charge_code_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "charge_code_code" CHECK ("charge_code"."code" ~ '^[A-Z][A-Z0-9_]{0,11}$'),
	CONSTRAINT "charge_code_name" CHECK (length(trim("charge_code"."name")) between 2 and 80),
	CONSTRAINT "charge_code_system_active" CHECK ("charge_code"."system_key" is null or "charge_code"."is_active")
);
--> statement-breakpoint
CREATE TABLE "tax_code" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" "tax_kind" NOT NULL,
	"rate_bps" integer,
	"amount_minor" bigint,
	"inclusive" boolean DEFAULT false NOT NULL,
	"compound_order" smallint DEFAULT 1 NOT NULL,
	"account_id" uuid NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_code_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "tax_code_code" CHECK ("tax_code"."code" ~ '^[A-Z][A-Z0-9_]{0,11}$'),
	CONSTRAINT "tax_code_name" CHECK (length(trim("tax_code"."name")) between 2 and 80),
	CONSTRAINT "tax_code_amount" CHECK (("tax_code"."kind" = 'percent' and "tax_code"."rate_bps" between 1 and 10000 and "tax_code"."amount_minor" is null) or ("tax_code"."kind" <> 'percent' and "tax_code"."amount_minor" > 0 and "tax_code"."rate_bps" is null)),
	CONSTRAINT "tax_code_order" CHECK ("tax_code"."compound_order" between 1 and 9),
	CONSTRAINT "tax_code_validity" CHECK ("tax_code"."valid_from" is null or "tax_code"."valid_to" is null or "tax_code"."valid_to" > "tax_code"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "tax_rule" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"charge_code_id" uuid NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"slab_min_minor" bigint,
	"slab_max_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_rule_slab" CHECK (("tax_rule"."slab_min_minor" is null or "tax_rule"."slab_min_minor" >= 0) and ("tax_rule"."slab_min_minor" is null or "tax_rule"."slab_max_minor" is null or "tax_rule"."slab_max_minor" > "tax_rule"."slab_min_minor"))
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charge_code" ADD CONSTRAINT "charge_code_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charge_code" ADD CONSTRAINT "charge_code_account_fk" FOREIGN KEY ("org_id","property_id","revenue_account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_code" ADD CONSTRAINT "tax_code_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_code" ADD CONSTRAINT "tax_code_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_tax_code_fk" FOREIGN KEY ("org_id","property_id","tax_code_id") REFERENCES "public"."tax_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;