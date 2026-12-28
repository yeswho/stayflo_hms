CREATE TYPE "public"."website_domain_failure" AS ENUM('ownership_not_found', 'dns_not_pointing', 'taken', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."website_domain_status" AS ENUM('pending', 'active', 'failed');--> statement-breakpoint
CREATE TABLE "website_domain" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hostname" text NOT NULL,
	"status" "website_domain_status" DEFAULT 'pending' NOT NULL,
	"failure_reason" "website_domain_failure",
	"token" text NOT NULL,
	"ownership_ok" boolean,
	"routing_ok" boolean,
	"provider_records" jsonb,
	"provider_added" boolean DEFAULT false NOT NULL,
	"check_seq" integer DEFAULT 1 NOT NULL,
	"checks" integer DEFAULT 0 NOT NULL,
	"check_deadline" timestamp with time zone NOT NULL,
	"last_checked_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_domain_property_unique" UNIQUE("property_id"),
	CONSTRAINT "website_domain_hostname_format" CHECK ("website_domain"."hostname" ~ '^[a-z0-9.-]{4,253}$' and "website_domain"."hostname" like '%.%'),
	CONSTRAINT "website_domain_failed_reason" CHECK (("website_domain"."status" = 'failed') = ("website_domain"."failure_reason" is not null)),
	CONSTRAINT "website_domain_active_verified" CHECK ("website_domain"."status" <> 'active' or "website_domain"."verified_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "website_domain" ADD CONSTRAINT "website_domain_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "website_domain_active_unique" ON "website_domain" USING btree ("hostname") WHERE "website_domain"."status" = 'active';--> statement-breakpoint
CREATE INDEX "website_domain_hostname_idx" ON "website_domain" USING btree ("hostname");