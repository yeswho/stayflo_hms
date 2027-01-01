CREATE TYPE "public"."cash_transfer_direction" AS ENUM('deposit', 'withdrawal');--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'cash';--> statement-breakpoint
ALTER TYPE "public"."night_audit_precheck" ADD VALUE 'expense_waiting';--> statement-breakpoint
ALTER TYPE "public"."night_audit_precheck" ADD VALUE 'cash_count';--> statement-breakpoint
CREATE TABLE "cash_count" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"previous_count_id" uuid,
	"opening_minor" bigint NOT NULL,
	"cash_in_minor" bigint NOT NULL,
	"cash_out_minor" bigint NOT NULL,
	"banked_minor" bigint NOT NULL,
	"expected_minor" bigint NOT NULL,
	"counted_minor" bigint NOT NULL,
	"difference_minor" bigint NOT NULL,
	"notes" jsonb,
	"coins_minor" bigint,
	"reason" text,
	"journal_entry_id" uuid,
	"counted_by" text NOT NULL,
	"counted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_count_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "cash_count_sums" CHECK (("cash_count"."previous_count_id" is null or "cash_count"."expected_minor" = "cash_count"."opening_minor" + "cash_count"."cash_in_minor" - "cash_count"."cash_out_minor" - "cash_count"."banked_minor") and "cash_count"."difference_minor" = "cash_count"."counted_minor" - "cash_count"."expected_minor"),
	CONSTRAINT "cash_count_amounts" CHECK ("cash_count"."counted_minor" >= 0 and "cash_count"."cash_in_minor" >= 0 and "cash_count"."cash_out_minor" >= 0 and ("cash_count"."coins_minor" is null or "cash_count"."coins_minor" >= 0)),
	CONSTRAINT "cash_count_opening" CHECK ("cash_count"."previous_count_id" is not null or ("cash_count"."opening_minor" = 0 and "cash_count"."cash_in_minor" = 0 and "cash_count"."cash_out_minor" = 0 and "cash_count"."banked_minor" = 0 and "cash_count"."expected_minor" = "cash_count"."counted_minor")),
	CONSTRAINT "cash_count_difference" CHECK (("cash_count"."difference_minor" = 0) = ("cash_count"."journal_entry_id" is null) and ("cash_count"."difference_minor" = 0 or "cash_count"."reason" is not null) and ("cash_count"."reason" is null or length(trim("cash_count"."reason")) between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "cash_transfer" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" "cash_transfer_direction" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reference" text,
	"note" text,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_transfer_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "cash_transfer_amount" CHECK ("cash_transfer"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "daily_stat" ADD COLUMN "expenses_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_stat" ADD COLUMN "bills_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_stat" ADD COLUMN "vendor_paid_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_count" ADD CONSTRAINT "cash_count_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_count" ADD CONSTRAINT "cash_count_day_fk" FOREIGN KEY ("property_id","business_date") REFERENCES "public"."business_day"("property_id","business_date") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_count" ADD CONSTRAINT "cash_count_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_count" ADD CONSTRAINT "cash_count_previous_fk" FOREIGN KEY ("org_id","property_id","previous_count_id") REFERENCES "public"."cash_count"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transfer" ADD CONSTRAINT "cash_transfer_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transfer" ADD CONSTRAINT "cash_transfer_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_count_one_per_day" ON "cash_count" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_count_previous_unique" ON "cash_count" USING btree ("previous_count_id") WHERE "cash_count"."previous_count_id" is not null;--> statement-breakpoint
CREATE INDEX "cash_transfer_property_date_idx" ON "cash_transfer" USING btree ("property_id","business_date");