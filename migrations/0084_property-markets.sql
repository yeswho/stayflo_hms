ALTER TYPE "public"."fiscal_calendar" ADD VALUE 'april';--> statement-breakpoint
ALTER TABLE "property" RENAME COLUMN "vat_pan" TO "tax_id";--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "country" char(2) DEFAULT 'NP' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_country_format" CHECK ("property"."country" ~ '^[A-Z]{2}$');