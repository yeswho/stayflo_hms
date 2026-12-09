CREATE TYPE "public"."folio_status" AS ENUM('open', 'settled', 'closed');--> statement-breakpoint
CREATE TYPE "public"."payee_type" AS ENUM('guest', 'company');--> statement-breakpoint
CREATE TYPE "public"."reservation_guarantee" AS ENUM('none', 'card', 'deposit', 'company');--> statement-breakpoint
CREATE TYPE "public"."reservation_source" AS ENUM('walk_in', 'phone', 'email', 'ota', 'direct', 'import');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show');--> statement-breakpoint
CREATE TABLE "folio" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid,
	"window_no" smallint DEFAULT 1 NOT NULL,
	"payee_type" "payee_type" DEFAULT 'guest' NOT NULL,
	"payee_name" text NOT NULL,
	"payee_pan" text,
	"status" "folio_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folio_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "folio_reservation_window_unique" UNIQUE("reservation_id","window_no"),
	CONSTRAINT "folio_window_no" CHECK ("folio"."window_no" between 1 and 9)
);
--> statement-breakpoint
CREATE TABLE "confirmation_sequence" (
	"org_id" text NOT NULL,
	"property_id" uuid PRIMARY KEY NOT NULL,
	"prefix" text NOT NULL,
	"next_value" integer DEFAULT 100001 NOT NULL,
	CONSTRAINT "confirmation_sequence_prefix" CHECK ("confirmation_sequence"."prefix" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "reservation" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"confirmation_no" text NOT NULL,
	"guest_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"arrival" date NOT NULL,
	"departure" date NOT NULL,
	"stay" daterange GENERATED ALWAYS AS (daterange(arrival, departure, '[)')) STORED,
	"adults" smallint NOT NULL,
	"children" smallint DEFAULT 0 NOT NULL,
	"status" "reservation_status" DEFAULT 'confirmed' NOT NULL,
	"source" "reservation_source" NOT NULL,
	"channel_ref" text,
	"group_code" text,
	"guarantee" "reservation_guarantee" DEFAULT 'none' NOT NULL,
	"special_requests" text,
	"rate_override_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"import_batch_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_property_confirmation_unique" UNIQUE("property_id","confirmation_no"),
	CONSTRAINT "reservation_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "reservation_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "reservation_dates" CHECK ("reservation"."departure" > "reservation"."arrival"),
	CONSTRAINT "reservation_occupancy" CHECK ("reservation"."adults" between 1 and 20 and "reservation"."children" between 0 and 20),
	CONSTRAINT "reservation_cancelled" CHECK (("reservation"."status" = 'cancelled') = ("reservation"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "reservation_night" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"stay_date" date NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"quoted_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"posted_posting_id" uuid,
	CONSTRAINT "reservation_night_reservation_id_stay_date_pk" PRIMARY KEY("reservation_id","stay_date"),
	CONSTRAINT "reservation_night_amount" CHECK ("reservation_night"."amount_minor" >= 0 and "reservation_night"."quoted_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "folio" ADD CONSTRAINT "folio_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confirmation_sequence" ADD CONSTRAINT "confirmation_sequence_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_guest_fk" FOREIGN KEY ("org_id","guest_id") REFERENCES "public"."guest"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD CONSTRAINT "reservation_night_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD CONSTRAINT "reservation_night_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reservation_property_arrival_idx" ON "reservation" USING btree ("property_id","arrival");--> statement-breakpoint
CREATE INDEX "reservation_property_departure_idx" ON "reservation" USING btree ("property_id","departure");--> statement-breakpoint
CREATE INDEX "reservation_property_status_idx" ON "reservation" USING btree ("property_id","status");--> statement-breakpoint
CREATE INDEX "reservation_org_guest_idx" ON "reservation" USING btree ("org_id","guest_id");--> statement-breakpoint
CREATE INDEX "reservation_night_property_date_idx" ON "reservation_night" USING btree ("property_id","stay_date");