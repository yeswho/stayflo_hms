CREATE TYPE "public"."cbms_sync_status" AS ENUM('pending', 'synced', 'failed');--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'sales_register';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'materialized_view';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'audit_trail';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'cbms_unsynced';--> statement-breakpoint
CREATE TABLE "cbms_sync" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"status" "cbms_sync_status" DEFAULT 'pending' NOT NULL,
	"reason" text,
	"last_code" text,
	"last_error" text,
	"seq" integer DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"realtime" boolean DEFAULT true NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cbms_sync_invoice_id_pk" PRIMARY KEY("invoice_id"),
	CONSTRAINT "cbms_sync_counts" CHECK ("cbms_sync"."seq" >= 1 and "cbms_sync"."attempts" >= 0),
	CONSTRAINT "cbms_sync_synced" CHECK (("cbms_sync"."status" = 'synced') = ("cbms_sync"."synced_at" is not null) and ("cbms_sync"."status" <> 'failed' or "cbms_sync"."reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "cbms_sync" ADD CONSTRAINT "cbms_sync_invoice_fk" FOREIGN KEY ("org_id","property_id","invoice_id") REFERENCES "public"."invoice"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cbms_sync_property_status_idx" ON "cbms_sync" USING btree ("property_id","status");