CREATE TYPE "public"."company_account_kind" AS ENUM('company', 'ota');--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'city_ledger';--> statement-breakpoint
ALTER TYPE "public"."posting_source" ADD VALUE 'city_ledger';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'ar_aging';--> statement-breakpoint
CREATE TABLE "ar_allocation" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "ar_allocation_payment_id_item_id_pk" PRIMARY KEY("payment_id","item_id"),
	CONSTRAINT "ar_allocation_amount" CHECK ("ar_allocation"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "ar_item" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_account_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"posting_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"business_date" date NOT NULL,
	"due_date" date NOT NULL,
	"description" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ar_item_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "ar_item_posting_unique" UNIQUE("posting_id"),
	CONSTRAINT "ar_item_amount" CHECK ("ar_item"."amount_minor" > 0),
	CONSTRAINT "ar_item_due" CHECK ("ar_item"."due_date" >= "ar_item"."business_date"),
	CONSTRAINT "ar_item_description" CHECK (length(trim("ar_item"."description")) between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "ar_payment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_account_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"reference" text,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ar_payment_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "ar_payment_amount" CHECK ("ar_payment"."amount_minor" > 0),
	CONSTRAINT "ar_payment_method" CHECK ("ar_payment"."method" in ('cash', 'card_terminal', 'bank', 'other'))
);
--> statement-breakpoint
CREATE TABLE "ar_write_off" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ar_write_off_amount" CHECK ("ar_write_off"."amount_minor" > 0),
	CONSTRAINT "ar_write_off_reason" CHECK (length(trim("ar_write_off"."reason")) between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "company_account" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "company_account_kind" DEFAULT 'company' NOT NULL,
	"name" text NOT NULL,
	"tax_id" text,
	"email" text,
	"address" text,
	"contact_name" text,
	"credit_limit_minor" bigint,
	"payment_terms_days" smallint DEFAULT 30 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_account_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "company_account_name" CHECK (length(trim("company_account"."name")) between 2 and 120),
	CONSTRAINT "company_account_tax_id" CHECK ("company_account"."tax_id" is null or "company_account"."tax_id" ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'),
	CONSTRAINT "company_account_email" CHECK ("company_account"."email" is null or "company_account"."email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
	CONSTRAINT "company_account_credit_limit" CHECK ("company_account"."credit_limit_minor" is null or "company_account"."credit_limit_minor" >= 0),
	CONSTRAINT "company_account_terms" CHECK ("company_account"."payment_terms_days" between 0 and 365)
);
--> statement-breakpoint
ALTER TABLE "email_log" DROP CONSTRAINT "email_log_kind";--> statement-breakpoint
ALTER TABLE "folio" ADD COLUMN "company_account_id" uuid;--> statement-breakpoint
ALTER TABLE "ar_allocation" ADD CONSTRAINT "ar_allocation_payment_fk" FOREIGN KEY ("org_id","property_id","payment_id") REFERENCES "public"."ar_payment"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_allocation" ADD CONSTRAINT "ar_allocation_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."ar_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_item" ADD CONSTRAINT "ar_item_account_fk" FOREIGN KEY ("org_id","property_id","company_account_id") REFERENCES "public"."company_account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_item" ADD CONSTRAINT "ar_item_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_item" ADD CONSTRAINT "ar_item_posting_fk" FOREIGN KEY ("posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_payment" ADD CONSTRAINT "ar_payment_account_fk" FOREIGN KEY ("org_id","property_id","company_account_id") REFERENCES "public"."company_account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_payment" ADD CONSTRAINT "ar_payment_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_write_off" ADD CONSTRAINT "ar_write_off_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."ar_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_write_off" ADD CONSTRAINT "ar_write_off_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_write_off" ADD CONSTRAINT "ar_write_off_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_account" ADD CONSTRAINT "company_account_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ar_allocation_item_idx" ON "ar_allocation" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "ar_item_account_idx" ON "ar_item" USING btree ("company_account_id","business_date");--> statement-breakpoint
CREATE INDEX "ar_payment_account_idx" ON "ar_payment" USING btree ("company_account_id","business_date");--> statement-breakpoint
CREATE INDEX "ar_write_off_item_idx" ON "ar_write_off" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "company_account_name_unique" ON "company_account" USING btree ("property_id",lower("name"));--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_kind" CHECK ("email_log"."kind" in ('booking_confirmed', 'booking_modified', 'booking_cancelled', 'staff_alert', 'statement'));