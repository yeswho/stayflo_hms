ALTER TABLE "rate_plan" ADD COLUMN "bookable_online" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "website" ADD CONSTRAINT "website_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "website" ADD CONSTRAINT "website_slug_format" CHECK ("website"."slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$' and "website"."slug" !~ '--');--> statement-breakpoint
-- Sites published in Unit 10.1 had no address yet; they go back to unpublished until one is chosen
UPDATE "website" SET "published" = false WHERE "published" AND "slug" IS NULL;--> statement-breakpoint
ALTER TABLE "website" ADD CONSTRAINT "website_published_needs_slug" CHECK (not "website"."published" or "website"."slug" is not null);