CREATE TYPE "public"."night_audit_run_status" AS ENUM('pending', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."night_audit_step_name" AS ENUM('no_shows', 'room_charges', 'journal', 'statistics', 'close_day', 'exports');--> statement-breakpoint
CREATE TYPE "public"."night_audit_step_status" AS ENUM('pending', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."night_audit_trigger" AS ENUM('manual', 'scheduled');--> statement-breakpoint
CREATE TYPE "public"."night_audit_precheck" AS ENUM('arrival', 'departure', 'house_folio', 'payment_intent');--> statement-breakpoint
CREATE TABLE "night_audit_ack" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"check" "night_audit_precheck" NOT NULL,
	"item_id" uuid NOT NULL,
	"note" text,
	"acknowledged_by" text NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "night_audit_ack_property_id_business_date_check_item_id_pk" PRIMARY KEY("property_id","business_date","check","item_id")
);
--> statement-breakpoint
CREATE TABLE "night_audit_run" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"trigger" "night_audit_trigger" NOT NULL,
	"status" "night_audit_run_status" DEFAULT 'pending' NOT NULL,
	"started_by" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "night_audit_run_org_property_id_unique" UNIQUE("org_id","property_id","id")
);
--> statement-breakpoint
CREATE TABLE "night_audit_step" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step" "night_audit_step_name" NOT NULL,
	"status" "night_audit_step_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"output" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "night_audit_step_run_id_step_pk" PRIMARY KEY("run_id","step")
);
--> statement-breakpoint
ALTER TABLE "night_audit_ack" ADD CONSTRAINT "night_audit_ack_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_ack" ADD CONSTRAINT "night_audit_ack_day_fk" FOREIGN KEY ("property_id","business_date") REFERENCES "public"."business_day"("property_id","business_date") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_run" ADD CONSTRAINT "night_audit_run_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_run" ADD CONSTRAINT "night_audit_run_day_fk" FOREIGN KEY ("property_id","business_date") REFERENCES "public"."business_day"("property_id","business_date") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_step" ADD CONSTRAINT "night_audit_step_run_fk" FOREIGN KEY ("org_id","property_id","run_id") REFERENCES "public"."night_audit_run"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "night_audit_run_one_per_day" ON "night_audit_run" USING btree ("property_id","business_date") WHERE "night_audit_run"."status" in ('pending', 'running', 'succeeded');