CREATE TYPE "public"."invoice_series" AS ENUM('invoice', 'credit_note');--> statement-breakpoint
CREATE TABLE "invoice" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series" "invoice_series" NOT NULL,
	"fiscal_year" text NOT NULL,
	"number" bigint NOT NULL,
	"folio_id" uuid NOT NULL,
	"ref_invoice_id" uuid,
	"reason" text,
	"buyer_name" text NOT NULL,
	"buyer_pan" text,
	"seller" jsonb NOT NULL,
	"currency" text NOT NULL,
	"lines" jsonb NOT NULL,
	"totals" jsonb NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_business_date" date NOT NULL,
	"issued_by" text NOT NULL,
	"print_count" integer DEFAULT 0 NOT NULL,
	"last_printed_at" timestamp with time zone,
	"pdf_key" text,
	CONSTRAINT "invoice_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "invoice_number_unique" UNIQUE("property_id","fiscal_year","series","number"),
	CONSTRAINT "invoice_ref_unique" UNIQUE("ref_invoice_id"),
	CONSTRAINT "invoice_number" CHECK ("invoice"."number" >= 1),
	CONSTRAINT "invoice_credit_note" CHECK (("invoice"."series" = 'credit_note') = ("invoice"."ref_invoice_id" is not null) and ("invoice"."series" = 'invoice' or length(trim("invoice"."reason")) >= 3)),
	CONSTRAINT "invoice_buyer" CHECK (length(trim("invoice"."buyer_name")) between 1 and 120 and ("invoice"."buyer_pan" is null or "invoice"."buyer_pan" ~ '^[0-9]{9}$')),
	CONSTRAINT "invoice_print_count" CHECK ("invoice"."print_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_posting" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"posting_id" uuid NOT NULL,
	CONSTRAINT "invoice_posting_posting_id_pk" PRIMARY KEY("posting_id")
);
--> statement-breakpoint
CREATE TABLE "invoice_sequence" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"fiscal_year" text NOT NULL,
	"series" "invoice_series" NOT NULL,
	"next_no" bigint NOT NULL,
	CONSTRAINT "invoice_sequence_property_id_fiscal_year_series_pk" PRIMARY KEY("property_id","fiscal_year","series"),
	CONSTRAINT "invoice_sequence_next" CHECK ("invoice_sequence"."next_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_ref_fk" FOREIGN KEY ("ref_invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_posting" ADD CONSTRAINT "invoice_posting_invoice_fk" FOREIGN KEY ("org_id","property_id","invoice_id") REFERENCES "public"."invoice"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_posting" ADD CONSTRAINT "invoice_posting_posting_fk" FOREIGN KEY ("posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_sequence" ADD CONSTRAINT "invoice_sequence_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_folio_idx" ON "invoice" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "invoice_posting_invoice_idx" ON "invoice_posting" USING btree ("invoice_id");