CREATE TYPE "public"."stock_department" AS ENUM('kitchen', 'housekeeping', 'rooms', 'engineering', 'events', 'other');--> statement-breakpoint
CREATE TYPE "public"."stock_movement_kind" AS ENUM('receipt', 'opening', 'issue', 'transfer_out', 'transfer_in', 'waste', 'adjustment', 'return');--> statement-breakpoint
CREATE TYPE "public"."stock_unit" AS ENUM('kg', 'litre', 'piece', 'packet', 'bottle', 'box', 'can', 'dozen');--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'stores';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'stock_on_hand';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'stock_movements';--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'consumption';--> statement-breakpoint
ALTER TYPE "public"."property_role" ADD VALUE 'storekeeper';--> statement-breakpoint
CREATE TABLE "stock_balance" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity_milli" bigint DEFAULT 0 NOT NULL,
	"value_minor" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_balance_store_id_item_id_pk" PRIMARY KEY("store_id","item_id"),
	CONSTRAINT "stock_balance_not_negative" CHECK ("stock_balance"."quantity_milli" >= 0 and "stock_balance"."value_minor" >= 0 and ("stock_balance"."quantity_milli" > 0 or "stock_balance"."value_minor" = 0))
);
--> statement-breakpoint
CREATE TABLE "stock_count" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"reason" text,
	"difference_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"business_date" date NOT NULL,
	"journal_entry_id" uuid,
	"counted_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_count_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "stock_count_reason" CHECK ("stock_count"."reason" is null or length(trim("stock_count"."reason")) between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "stock_count_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"expected_milli" bigint NOT NULL,
	"counted_milli" bigint NOT NULL,
	"value_minor" bigint NOT NULL,
	CONSTRAINT "stock_count_line_count_id_item_id_pk" PRIMARY KEY("count_id","item_id"),
	CONSTRAINT "stock_count_line_quantities" CHECK ("stock_count_line"."expected_milli" >= 0 and "stock_count_line"."counted_milli" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_item" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"unit" "stock_unit" NOT NULL,
	"expense_category_id" uuid NOT NULL,
	"reorder_level_milli" bigint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_item_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "stock_item_name" CHECK (length(trim("stock_item"."name")) between 2 and 80 and ("stock_item"."name_ne" is null or length(trim("stock_item"."name_ne")) between 1 and 80)),
	CONSTRAINT "stock_item_reorder" CHECK ("stock_item"."reorder_level_milli" between 0 and 9999999999)
);
--> statement-breakpoint
CREATE TABLE "stock_movement" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" "stock_movement_kind" NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"value_minor" bigint NOT NULL,
	"balance_quantity_milli" bigint NOT NULL,
	"balance_value_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"department" "stock_department",
	"reason" text,
	"transfer_id" uuid,
	"count_id" uuid,
	"bill_id" uuid,
	"journal_entry_id" uuid,
	"business_date" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movement_direction" CHECK (case
      when "stock_movement"."kind" in ('receipt', 'opening', 'transfer_in') then "stock_movement"."quantity_milli" > 0 and "stock_movement"."value_minor" >= 0
      when "stock_movement"."kind" in ('issue', 'transfer_out', 'waste', 'return') then "stock_movement"."quantity_milli" < 0 and "stock_movement"."value_minor" <= 0
      else "stock_movement"."quantity_milli" <> 0 and sign("stock_movement"."value_minor") in (0, sign("stock_movement"."quantity_milli"))
    end),
	CONSTRAINT "stock_movement_balance" CHECK ("stock_movement"."balance_quantity_milli" >= 0 and "stock_movement"."balance_value_minor" >= 0 and ("stock_movement"."balance_quantity_milli" > 0 or "stock_movement"."balance_value_minor" = 0)),
	CONSTRAINT "stock_movement_department" CHECK (("stock_movement"."kind" = 'issue') = ("stock_movement"."department" is not null)),
	CONSTRAINT "stock_movement_reason" CHECK (("stock_movement"."reason" is null or length(trim("stock_movement"."reason")) between 1 and 300) and ("stock_movement"."kind" not in ('waste', 'adjustment') or "stock_movement"."reason" is not null)),
	CONSTRAINT "stock_movement_transfer" CHECK (("stock_movement"."kind" in ('transfer_out', 'transfer_in')) = ("stock_movement"."transfer_id" is not null)),
	CONSTRAINT "stock_movement_count" CHECK (("stock_movement"."kind" = 'adjustment') = ("stock_movement"."count_id" is not null)),
	CONSTRAINT "stock_movement_bill" CHECK (("stock_movement"."kind" in ('receipt', 'return')) = ("stock_movement"."bill_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "store" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "store_name" CHECK (length(trim("store"."name")) between 2 and 60 and ("store"."name_ne" is null or length(trim("store"."name_ne")) between 1 and 60))
);
--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD COLUMN "stock_item_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD COLUMN "store_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_store_fk" FOREIGN KEY ("org_id","property_id","store_id") REFERENCES "public"."store"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count" ADD CONSTRAINT "stock_count_store_fk" FOREIGN KEY ("org_id","property_id","store_id") REFERENCES "public"."store"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count" ADD CONSTRAINT "stock_count_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_count_fk" FOREIGN KEY ("org_id","property_id","count_id") REFERENCES "public"."stock_count"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line" ADD CONSTRAINT "stock_count_line_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item" ADD CONSTRAINT "stock_item_category_fk" FOREIGN KEY ("org_id","property_id","expense_category_id") REFERENCES "public"."expense_category"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_store_fk" FOREIGN KEY ("org_id","property_id","store_id") REFERENCES "public"."store"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_count_fk" FOREIGN KEY ("org_id","property_id","count_id") REFERENCES "public"."stock_count"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_journal_fk" FOREIGN KEY ("org_id","property_id","journal_entry_id") REFERENCES "public"."journal_entry"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_balance_item_idx" ON "stock_balance" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "stock_count_store_idx" ON "stock_count" USING btree ("property_id","store_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_count_line_item_idx" ON "stock_count_line" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_item_name_unique" ON "stock_item" USING btree ("property_id",lower("name"));--> statement-breakpoint
CREATE INDEX "stock_item_category_idx" ON "stock_item" USING btree ("expense_category_id");--> statement-breakpoint
CREATE INDEX "stock_movement_item_idx" ON "stock_movement" USING btree ("property_id","item_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movement_date_idx" ON "stock_movement" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_movement_bill_idx" ON "stock_movement" USING btree ("bill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "store_name_unique" ON "store" USING btree ("property_id",lower("name"));--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_item_fk" FOREIGN KEY ("org_id","property_id","stock_item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_store_fk" FOREIGN KEY ("org_id","property_id","store_id") REFERENCES "public"."store"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_stock" CHECK (("purchase_bill_line"."stock_item_id" is null) = ("purchase_bill_line"."store_id" is null) and ("purchase_bill_line"."stock_item_id" is null or "purchase_bill_line"."expense_category_id" is null));