CREATE TYPE "public"."website_template" AS ENUM('classic', 'horizon', 'courtyard');--> statement-breakpoint
CREATE TABLE "website" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template" "website_template" DEFAULT 'classic' NOT NULL,
	"content" jsonb NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"published_template" "website_template",
	"published_content" jsonb,
	"published_at" timestamp with time zone,
	"published_by" text,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_property_unique" UNIQUE("property_id"),
	CONSTRAINT "website_published_copy" CHECK (("website"."published_content" is null) = ("website"."published_template" is null) and ("website"."published_content" is null) = ("website"."published_at" is null)),
	CONSTRAINT "website_published_needs_copy" CHECK (not "website"."published" or "website"."published_content" is not null)
);
--> statement-breakpoint
CREATE TABLE "website_media" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"large_key" text NOT NULL,
	"small_key" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"small_width" integer NOT NULL,
	"small_height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_media_size" CHECK ("website_media"."width" between 1 and 4000 and "website_media"."height" between 1 and 4000 and "website_media"."small_width" between 1 and "website_media"."width" and "website_media"."small_height" between 1 and "website_media"."height" and "website_media"."bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "website" ADD CONSTRAINT "website_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_media" ADD CONSTRAINT "website_media_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_media_property_idx" ON "website_media" USING btree ("property_id","created_at");