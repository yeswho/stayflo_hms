CREATE TYPE "public"."posting_kind" AS ENUM('charge', 'tax', 'payment', 'refund', 'adjustment', 'transfer');--> statement-breakpoint
CREATE TYPE "public"."posting_source" AS ENUM('manual', 'night_audit', 'payment', 'transfer', 'import', 'cancellation');--> statement-breakpoint
CREATE TABLE "folio_posting" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folio_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"kind" "posting_kind" NOT NULL,
	"charge_code_id" uuid,
	"tax_code_id" uuid,
	"parent_posting_id" uuid,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_amount_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"currency" text NOT NULL,
	"description" text NOT NULL,
	"reverses_posting_id" uuid,
	"reason" text,
	"source" "posting_source" DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"journal_entry_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folio_posting_reverses_unique" UNIQUE("reverses_posting_id"),
	CONSTRAINT "folio_posting_quantity" CHECK ("folio_posting"."quantity" <> 0),
	CONSTRAINT "folio_posting_description" CHECK (length(trim("folio_posting"."description")) between 1 and 200),
	CONSTRAINT "folio_posting_tax" CHECK (("folio_posting"."kind" = 'tax') = ("folio_posting"."tax_code_id" is not null) and ("folio_posting"."kind" <> 'tax' or "folio_posting"."parent_posting_id" is not null)),
	CONSTRAINT "folio_posting_charge" CHECK ("folio_posting"."kind" not in ('charge', 'tax') or "folio_posting"."charge_code_id" is not null),
	CONSTRAINT "folio_posting_reason" CHECK ("folio_posting"."reverses_posting_id" is null or length(trim("folio_posting"."reason")) >= 3)
);
--> statement-breakpoint
ALTER TABLE "charge_code" ALTER COLUMN "system_key" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "folio" ADD CONSTRAINT "folio_org_property_id_unique" UNIQUE("org_id","property_id","id");--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_tax_code_fk" FOREIGN KEY ("org_id","property_id","tax_code_id") REFERENCES "public"."tax_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_parent_fk" FOREIGN KEY ("parent_posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_reverses_fk" FOREIGN KEY ("reverses_posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "folio_posting_source_unique" ON "folio_posting" USING btree ("source","source_ref") WHERE "folio_posting"."source" in ('night_audit', 'payment', 'cancellation') and "folio_posting"."parent_posting_id" is null and "folio_posting"."reverses_posting_id" is null;--> statement-breakpoint
CREATE INDEX "folio_posting_folio_idx" ON "folio_posting" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "folio_posting_property_date_idx" ON "folio_posting" USING btree ("property_id","business_date");--> statement-breakpoint
ALTER TABLE "charge_code" ADD CONSTRAINT "charge_code_system_key" CHECK ("charge_code"."system_key" in ('room', 'cancellation_fee'));--> statement-breakpoint
DROP TYPE "public"."charge_system_key";