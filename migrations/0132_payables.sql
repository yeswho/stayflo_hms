ALTER TYPE "public"."journal_source" ADD VALUE 'payables';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'ap_aging';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'purchases';--> statement-breakpoint
CREATE TABLE "tds_type" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"rate_bps" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tds_type_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "tds_type_name" CHECK (length(trim("tds_type"."name")) between 2 and 80),
	CONSTRAINT "tds_type_rate" CHECK ("tds_type"."rate_bps" between 1 and 5000)
);
--> statement-breakpoint
CREATE TABLE "ap_allocation" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "ap_allocation_payment_id_bill_id_pk" PRIMARY KEY("payment_id","bill_id"),
	CONSTRAINT "ap_allocation_amount" CHECK ("ap_allocation"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "bill_cancellation" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"bill_id" uuid PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_cancellation_reason" CHECK (length(trim("bill_cancellation"."reason")) between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "purchase_bill" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"bill_number" text NOT NULL,
	"bill_date" date NOT NULL,
	"business_date" date NOT NULL,
	"due_date" date NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"note" text,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_bill_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "purchase_bill_number" CHECK (length(trim("purchase_bill"."bill_number")) between 1 and 40),
	CONSTRAINT "purchase_bill_amounts" CHECK ("purchase_bill"."subtotal_minor" > 0 and "purchase_bill"."vat_minor" >= 0 and "purchase_bill"."total_minor" = "purchase_bill"."subtotal_minor" + "purchase_bill"."vat_minor"),
	CONSTRAINT "purchase_bill_due" CHECK ("purchase_bill"."due_date" >= "purchase_bill"."bill_date"),
	CONSTRAINT "purchase_bill_note" CHECK ("purchase_bill"."note" is null or length(trim("purchase_bill"."note")) between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "purchase_bill_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	CONSTRAINT "purchase_bill_line_bill_id_line_no_pk" PRIMARY KEY("bill_id","line_no"),
	CONSTRAINT "purchase_bill_line_no" CHECK ("purchase_bill_line"."line_no" between 1 and 100),
	CONSTRAINT "purchase_bill_line_description" CHECK (length(trim("purchase_bill_line"."description")) between 1 and 200),
	CONSTRAINT "purchase_bill_line_amounts" CHECK ("purchase_bill_line"."quantity_milli" > 0 and "purchase_bill_line"."unit_price_minor" >= 0 and "purchase_bill_line"."amount_minor" > 0 and "purchase_bill_line"."vat_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vendor" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"tax_id" text,
	"vat_registered" boolean DEFAULT false NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"payment_terms_days" smallint DEFAULT 30 NOT NULL,
	"default_account_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "vendor_name" CHECK (length(trim("vendor"."name")) between 2 and 120),
	CONSTRAINT "vendor_tax_id" CHECK ("vendor"."tax_id" is null or "vendor"."tax_id" ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'),
	CONSTRAINT "vendor_email" CHECK ("vendor"."email" is null or "vendor"."email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
	CONSTRAINT "vendor_phone" CHECK ("vendor"."phone" is null or length(trim("vendor"."phone")) between 5 and 30),
	CONSTRAINT "vendor_terms" CHECK ("vendor"."payment_terms_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "vendor_credit" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"credit_number" text,
	"amount_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_credit_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "vendor_credit_amounts" CHECK ("vendor_credit"."amount_minor" > 0 and "vendor_credit"."vat_minor" >= 0),
	CONSTRAINT "vendor_credit_number" CHECK ("vendor_credit"."credit_number" is null or length(trim("vendor_credit"."credit_number")) between 1 and 40),
	CONSTRAINT "vendor_credit_reason" CHECK (length(trim("vendor_credit"."reason")) between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "vendor_payment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"tds_type_id" uuid,
	"tds_base_minor" bigint DEFAULT 0 NOT NULL,
	"tds_minor" bigint DEFAULT 0 NOT NULL,
	"currency" text NOT NULL,
	"reference" text,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_payment_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "vendor_payment_amount" CHECK ("vendor_payment"."amount_minor" > 0),
	CONSTRAINT "vendor_payment_method" CHECK ("vendor_payment"."method" in ('cash', 'bank', 'other')),
	CONSTRAINT "vendor_payment_tds" CHECK ("vendor_payment"."tds_minor" >= 0 and "vendor_payment"."tds_minor" < "vendor_payment"."amount_minor" and "vendor_payment"."tds_base_minor" >= 0 and "vendor_payment"."tds_base_minor" <= "vendor_payment"."amount_minor" and ("vendor_payment"."tds_type_id" is null) = ("vendor_payment"."tds_minor" = 0)),
	CONSTRAINT "vendor_payment_reference" CHECK ("vendor_payment"."reference" is null or length(trim("vendor_payment"."reference")) between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "tds_type" ADD CONSTRAINT "tds_type_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tds_type" ADD CONSTRAINT "tds_type_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_allocation" ADD CONSTRAINT "ap_allocation_payment_fk" FOREIGN KEY ("org_id","property_id","payment_id") REFERENCES "public"."vendor_payment"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_allocation" ADD CONSTRAINT "ap_allocation_bill_fk" FOREIGN KEY ("org_id","property_id","bill_id") REFERENCES "public"."purchase_bill"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_cancellation" ADD CONSTRAINT "bill_cancellation_bill_fk" FOREIGN KEY ("org_id","property_id","bill_id") REFERENCES "public"."purchase_bill"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_cancellation" ADD CONSTRAINT "bill_cancellation_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill" ADD CONSTRAINT "purchase_bill_vendor_fk" FOREIGN KEY ("org_id","property_id","vendor_id") REFERENCES "public"."vendor"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill" ADD CONSTRAINT "purchase_bill_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_bill_fk" FOREIGN KEY ("org_id","property_id","bill_id") REFERENCES "public"."purchase_bill"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor" ADD CONSTRAINT "vendor_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor" ADD CONSTRAINT "vendor_default_account_fk" FOREIGN KEY ("org_id","property_id","default_account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit" ADD CONSTRAINT "vendor_credit_bill_fk" FOREIGN KEY ("org_id","property_id","bill_id") REFERENCES "public"."purchase_bill"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit" ADD CONSTRAINT "vendor_credit_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit" ADD CONSTRAINT "vendor_credit_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payment" ADD CONSTRAINT "vendor_payment_vendor_fk" FOREIGN KEY ("org_id","property_id","vendor_id") REFERENCES "public"."vendor"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payment" ADD CONSTRAINT "vendor_payment_tds_fk" FOREIGN KEY ("org_id","property_id","tds_type_id") REFERENCES "public"."tds_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payment" ADD CONSTRAINT "vendor_payment_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tds_type_name_unique" ON "tds_type" USING btree ("property_id",lower("name"));--> statement-breakpoint
CREATE INDEX "ap_allocation_bill_idx" ON "ap_allocation" USING btree ("bill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_bill_number_unique" ON "purchase_bill" USING btree ("vendor_id",lower("bill_number"));--> statement-breakpoint
CREATE INDEX "purchase_bill_vendor_idx" ON "purchase_bill" USING btree ("vendor_id","bill_date");--> statement-breakpoint
CREATE INDEX "purchase_bill_property_date_idx" ON "purchase_bill" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "purchase_bill_line_account_idx" ON "purchase_bill_line" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_name_unique" ON "vendor" USING btree ("property_id",lower("name"));--> statement-breakpoint
CREATE INDEX "vendor_credit_bill_idx" ON "vendor_credit" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "vendor_payment_vendor_idx" ON "vendor_payment" USING btree ("vendor_id","business_date");--> statement-breakpoint
CREATE INDEX "vendor_payment_property_date_idx" ON "vendor_payment" USING btree ("property_id","business_date");