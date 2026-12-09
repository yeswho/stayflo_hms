CREATE TYPE "public"."journal_source" AS ENUM('folio_postings');--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"source" "journal_source" NOT NULL,
	"memo" text NOT NULL,
	"reverses_entry_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entry_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "journal_entry_reverses_unique" UNIQUE("reverses_entry_id"),
	CONSTRAINT "journal_entry_memo" CHECK (length(trim("journal_entry"."memo")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "journal_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"debit_minor" bigint DEFAULT 0 NOT NULL,
	"credit_minor" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "journal_line_side" CHECK ("journal_line"."debit_minor" >= 0 and "journal_line"."credit_minor" >= 0 and ("journal_line"."debit_minor" = 0) <> ("journal_line"."credit_minor" = 0))
);
--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reverses_fk" FOREIGN KEY ("reverses_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entry_fk" FOREIGN KEY ("org_id","property_id","entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_account_fk" FOREIGN KEY ("org_id","property_id","account_id") REFERENCES "public"."account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_entry_property_date_idx" ON "journal_entry" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "journal_line_entry_idx" ON "journal_line" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_line_account_idx" ON "journal_line" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folio_posting_unjournaled_idx" ON "folio_posting" USING btree ("property_id","business_date") WHERE "folio_posting"."journal_entry_id" is null;