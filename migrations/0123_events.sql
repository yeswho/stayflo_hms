CREATE TYPE "public"."event_slot" AS ENUM('half_day', 'full_day', 'evening', 'custom');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('enquiry', 'tentative', 'confirmed', 'completed', 'cancelled', 'lost');--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('training', 'meeting', 'conference', 'wedding', 'party', 'other');--> statement-breakpoint
CREATE TYPE "public"."venue_layout" AS ENUM('theatre', 'classroom', 'u_shape', 'boardroom', 'banquet', 'cocktail');--> statement-breakpoint
CREATE TABLE "event" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_no" integer NOT NULL,
	"name" text NOT NULL,
	"type" "event_type" NOT NULL,
	"status" "event_status" DEFAULT 'enquiry' NOT NULL,
	"option_date" date,
	"status_reason" text,
	"organiser_name" text NOT NULL,
	"organiser_pan" text,
	"company_account_id" uuid,
	"contact_name" text NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"notes" text,
	"special_requests" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "event_property_no_unique" UNIQUE("property_id","event_no"),
	CONSTRAINT "event_name" CHECK (length(trim("event"."name")) between 2 and 120),
	CONSTRAINT "event_option" CHECK (("event"."option_date" is null) or "event"."status" = 'tentative'),
	CONSTRAINT "event_reason" CHECK (("event"."status" in ('cancelled', 'lost')) = ("event"."status_reason" is not null)),
	CONSTRAINT "event_organiser" CHECK (length(trim("event"."organiser_name")) between 2 and 120 and ("event"."organiser_pan" is null or "event"."organiser_pan" ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$')),
	CONSTRAINT "event_contact" CHECK (length(trim("event"."contact_name")) between 2 and 120 and ("event"."contact_phone" is null or length("event"."contact_phone") <= 40) and ("event"."contact_email" is null or length("event"."contact_email") <= 254)),
	CONSTRAINT "event_text" CHECK (("event"."notes" is null or length("event"."notes") <= 2000) and ("event"."special_requests" is null or length("event"."special_requests") <= 2000) and ("event"."status_reason" is null or length(trim("event"."status_reason")) between 2 and 500))
);
--> statement-breakpoint
CREATE TABLE "event_day" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"date" date NOT NULL,
	"expected" integer NOT NULL,
	"guaranteed" integer NOT NULL,
	"actual" integer,
	CONSTRAINT "event_day_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "event_day_event_date_unique" UNIQUE("event_id","date"),
	CONSTRAINT "event_day_headcounts" CHECK ("event_day"."expected" between 0 and 10000 and "event_day"."guaranteed" between 0 and 10000 and ("event_day"."actual" is null or "event_day"."actual" between 0 and 10000))
);
--> statement-breakpoint
CREATE TABLE "event_sequence" (
	"org_id" text NOT NULL,
	"property_id" uuid PRIMARY KEY NOT NULL,
	"next_no" integer NOT NULL,
	CONSTRAINT "event_sequence_next" CHECK ("event_sequence"."next_no" >= 1)
);
--> statement-breakpoint
CREATE TABLE "event_session" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_day_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"during" "tstzrange" GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
	"layout" "venue_layout" NOT NULL,
	"slot" "event_slot" NOT NULL,
	"price_minor" bigint NOT NULL,
	"blocks_venue" boolean DEFAULT false NOT NULL,
	"sort" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "event_session_times" CHECK ("event_session"."ends_at" > "event_session"."starts_at" and "event_session"."ends_at" - "event_session"."starts_at" <= interval '24 hours'),
	CONSTRAINT "event_session_price" CHECK ("event_session"."price_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "venue" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"capacities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"half_day_minor" bigint,
	"full_day_minor" bigint,
	"evening_minor" bigint,
	"currency" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "venue_name" CHECK (length(trim("venue"."name")) between 2 and 60 and ("venue"."name_ne" is null or length(trim("venue"."name_ne")) between 1 and 60)),
	CONSTRAINT "venue_prices" CHECK (coalesce("venue"."half_day_minor", 0) >= 0 and coalesce("venue"."full_day_minor", 0) >= 0 and coalesce("venue"."evening_minor", 0) >= 0),
	CONSTRAINT "venue_currency" CHECK ("venue"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_company_account_fk" FOREIGN KEY ("org_id","property_id","company_account_id") REFERENCES "public"."company_account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_day" ADD CONSTRAINT "event_day_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sequence" ADD CONSTRAINT "event_sequence_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_session" ADD CONSTRAINT "event_session_day_fk" FOREIGN KEY ("org_id","property_id","event_day_id") REFERENCES "public"."event_day"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_session" ADD CONSTRAINT "event_session_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_session" ADD CONSTRAINT "event_session_venue_fk" FOREIGN KEY ("org_id","property_id","venue_id") REFERENCES "public"."venue"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue" ADD CONSTRAINT "venue_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_property_status_idx" ON "event" USING btree ("property_id","status");--> statement-breakpoint
CREATE INDEX "event_session_event_idx" ON "event_session" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_property_name_unique" ON "venue" USING btree ("property_id",lower("name"));