ALTER TYPE "public"."journal_source" ADD VALUE 'expense';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'expenses';--> statement-breakpoint
CREATE TABLE "expense_category" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"account_id" uuid NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_category_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "expense_category_name" CHECK (length(trim("expense_category"."name")) between 2 and 60 and ("expense_category"."name_ne" is null or length(trim("expense_category"."name_ne")) between 1 and 60)),
	CONSTRAINT "expense_category_sort" CHECK ("expense_category"."sort_order" between 0 and 999)
);
--> statement-breakpoint
CREATE TABLE "expense" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"total_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" "payment_method" NOT NULL,
	"vendor_id" uuid,
	"payee" text,
	"payee_tax_id" text,
	"reference" text,
	"note" text,
	"receipt_key" text,
	"business_date" date NOT NULL,
	"needs_approval" boolean NOT NULL,
	"journal_entry_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "expense_amounts" CHECK ("expense"."total_minor" > 0 and "expense"."vat_minor" >= 0 and "expense"."vat_minor" < "expense"."total_minor"),
	CONSTRAINT "expense_method" CHECK ("expense"."method" in ('cash', 'bank', 'other')),
	CONSTRAINT "expense_journal" CHECK ("expense"."needs_approval" = ("expense"."journal_entry_id" is null)),
	CONSTRAINT "expense_payee" CHECK ("expense"."payee" is null or length(trim("expense"."payee")) between 1 and 120),
	CONSTRAINT "expense_tax_id" CHECK ("expense"."payee_tax_id" is null or "expense"."payee_tax_id" ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'),
	CONSTRAINT "expense_vat_payee" CHECK ("expense"."vat_minor" = 0 or "expense"."payee_tax_id" is not null or "expense"."vendor_id" is not null),
	CONSTRAINT "expense_reference" CHECK ("expense"."reference" is null or length(trim("expense"."reference")) between 1 and 100),
	CONSTRAINT "expense_note" CHECK ("expense"."note" is null or length(trim("expense"."note")) between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "expense_decision" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"expense_id" uuid PRIMARY KEY NOT NULL,
	"approved" boolean NOT NULL,
	"reason" text,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid,
	"decided_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_decision_journal" CHECK ("expense_decision"."approved" = ("expense_decision"."journal_entry_id" is not null)),
	CONSTRAINT "expense_decision_reason" CHECK (("expense_decision"."approved" or "expense_decision"."reason" is not null) and ("expense_decision"."reason" is null or length(trim("expense_decision"."reason")) between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "expense_reversal" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"expense_id" uuid PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_reversal_reason" CHECK (length(trim("expense_reversal"."reason")) between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "payables_setting" (
	"org_id" text NOT NULL,
	"property_id" uuid PRIMARY KEY NOT NULL,
	"expense_approval_limit_minor" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payables_setting_limit" CHECK ("payables_setting"."expense_approval_limit_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_bill" ADD COLUMN "attachment_key" text;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD COLUMN "expense_category_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_category_fk" FOREIGN KEY ("org_id","property_id","category_id") REFERENCES "public"."expense_category"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_vendor_fk" FOREIGN KEY ("org_id","property_id","vendor_id") REFERENCES "public"."vendor"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_decision" ADD CONSTRAINT "expense_decision_expense_fk" FOREIGN KEY ("org_id","property_id","expense_id") REFERENCES "public"."expense"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_decision" ADD CONSTRAINT "expense_decision_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_reversal" ADD CONSTRAINT "expense_reversal_expense_fk" FOREIGN KEY ("org_id","property_id","expense_id") REFERENCES "public"."expense"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_reversal" ADD CONSTRAINT "expense_reversal_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payables_setting" ADD CONSTRAINT "payables_setting_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "expense_category_name_unique" ON "expense_category" USING btree ("property_id",lower("name"));--> statement-breakpoint
CREATE INDEX "expense_property_date_idx" ON "expense" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "expense_pending_idx" ON "expense" USING btree ("property_id") WHERE "expense"."needs_approval";--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_category_fk" FOREIGN KEY ("org_id","property_id","expense_category_id") REFERENCES "public"."expense_category"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;