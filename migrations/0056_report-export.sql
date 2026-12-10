CREATE TYPE "public"."report_export_format" AS ENUM('csv', 'xlsx');--> statement-breakpoint
CREATE TYPE "public"."report_export_status" AS ENUM('pending', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."report_name" AS ENUM('revenue', 'occupancy', 'movements', 'in_house', 'payments', 'tax', 'trial_balance');--> statement-breakpoint
CREATE TABLE "report_export" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report" "report_name" NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"format" "report_export_format" NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"status" "report_export_status" DEFAULT 'pending' NOT NULL,
	"file_key" text,
	"row_count" integer,
	"bytes" integer,
	"error" text,
	"requested_by" text NOT NULL,
	"night_audit_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "report_export_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "report_export_range" CHECK ("report_export"."to_date" >= "report_export"."from_date" and "report_export"."to_date" - "report_export"."from_date" <= 366),
	CONSTRAINT "report_export_locale" CHECK ("report_export"."locale" in ('en', 'ne')),
	CONSTRAINT "report_export_done" CHECK (("report_export"."status" = 'succeeded') = ("report_export"."file_key" is not null))
);
--> statement-breakpoint
ALTER TABLE "report_export" ADD CONSTRAINT "report_export_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_export_property_created_idx" ON "report_export" USING btree ("property_id","created_at");