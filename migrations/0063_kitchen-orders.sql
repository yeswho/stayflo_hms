CREATE TYPE "public"."kitchen_order_source" AS ENUM('guest_qr', 'staff');--> statement-breakpoint
CREATE TYPE "public"."kitchen_order_status" AS ENUM('placed', 'preparing', 'ready', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TABLE "kitchen_order" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"kot_no" integer NOT NULL,
	"room_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"source" "kitchen_order_source" NOT NULL,
	"status" "kitchen_order_status" DEFAULT 'placed' NOT NULL,
	"guest_name" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"placed_by" text NOT NULL,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"preparing_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"delivered_by" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "kitchen_order_kot_unique" UNIQUE("property_id","business_date","kot_no"),
	CONSTRAINT "kitchen_order_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "kitchen_order_kot_no" CHECK ("kitchen_order"."kot_no" >= 1),
	CONSTRAINT "kitchen_order_note" CHECK (length("kitchen_order"."note") <= 300),
	CONSTRAINT "kitchen_order_cancelled" CHECK (("kitchen_order"."status" = 'cancelled') = ("kitchen_order"."cancelled_at" is not null and "kitchen_order"."cancel_reason" is not null and length(trim("kitchen_order"."cancel_reason")) between 3 and 200)),
	CONSTRAINT "kitchen_order_delivered" CHECK (("kitchen_order"."status" = 'delivered') = ("kitchen_order"."delivered_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "kitchen_order_item" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"charge_code_id" uuid NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"quantity" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"posting_id" uuid,
	CONSTRAINT "kitchen_order_item_quantity" CHECK ("kitchen_order_item"."quantity" between 1 and 50),
	CONSTRAINT "kitchen_order_item_price" CHECK ("kitchen_order_item"."unit_price_minor" > 0),
	CONSTRAINT "kitchen_order_item_note" CHECK (length("kitchen_order_item"."note") <= 200)
);
--> statement-breakpoint
CREATE TABLE "kot_sequence" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"next_no" integer NOT NULL,
	CONSTRAINT "kot_sequence_property_id_business_date_pk" PRIMARY KEY("property_id","business_date"),
	CONSTRAINT "kot_sequence_next" CHECK ("kot_sequence"."next_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "kitchen_order" ADD CONSTRAINT "kitchen_order_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order" ADD CONSTRAINT "kitchen_order_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order" ADD CONSTRAINT "kitchen_order_reservation_fk" FOREIGN KEY ("org_id","property_id","reservation_id") REFERENCES "public"."reservation"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order_item" ADD CONSTRAINT "kitchen_order_item_order_fk" FOREIGN KEY ("org_id","property_id","order_id") REFERENCES "public"."kitchen_order"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order_item" ADD CONSTRAINT "kitchen_order_item_menu_item_fk" FOREIGN KEY ("org_id","property_id","menu_item_id") REFERENCES "public"."menu_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order_item" ADD CONSTRAINT "kitchen_order_item_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_order_item" ADD CONSTRAINT "kitchen_order_item_posting_fk" FOREIGN KEY ("posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kot_sequence" ADD CONSTRAINT "kot_sequence_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kitchen_order_status_idx" ON "kitchen_order" USING btree ("property_id","status");--> statement-breakpoint
CREATE INDEX "kitchen_order_reservation_idx" ON "kitchen_order" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "kitchen_order_item_order_idx" ON "kitchen_order_item" USING btree ("order_id");