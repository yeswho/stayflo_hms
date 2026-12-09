CREATE TYPE "public"."fiscal_calendar" AS ENUM('nepal', 'gregorian');--> statement-breakpoint
CREATE TYPE "public"."org_member_status" AS ENUM('active', 'removed');--> statement-breakpoint
CREATE TYPE "public"."organization_status" AS ENUM('active', 'suspended', 'deleted');--> statement-breakpoint
CREATE TABLE "org_member" (
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"clerk_membership_id" text NOT NULL,
	"clerk_role" text NOT NULL,
	"display_name" text,
	"email" text,
	"status" "org_member_status" DEFAULT 'active' NOT NULL,
	"clerk_created_at" bigint NOT NULL,
	"clerk_updated_at" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_member_org_id_user_id_pk" PRIMARY KEY("org_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text,
	"status" "organization_status" DEFAULT 'active' NOT NULL,
	"branding" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"clerk_updated_at" bigint NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "property" (
	"org_id" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"timezone" text DEFAULT 'Asia/Kathmandu' NOT NULL,
	"currency" char(3) DEFAULT 'NPR' NOT NULL,
	"current_business_date" date NOT NULL,
	"fiscal_calendar" "fiscal_calendar" DEFAULT 'nepal' NOT NULL,
	"night_audit_time" time,
	"checkin_time" time DEFAULT '14:00' NOT NULL,
	"checkout_time" time DEFAULT '12:00' NOT NULL,
	"vat_pan" text,
	"address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "property_org_id_slug_unique" UNIQUE("org_id","slug"),
	CONSTRAINT "property_slug_format" CHECK ("property"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "property_currency_format" CHECK ("property"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "org_member" ADD CONSTRAINT "org_member_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "org_member_user_id_idx" ON "org_member" USING btree ("user_id");