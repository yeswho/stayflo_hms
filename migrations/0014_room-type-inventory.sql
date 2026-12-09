CREATE TABLE "room_type_inventory" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"stay_date" date NOT NULL,
	"physical" integer NOT NULL,
	"out_of_order" integer DEFAULT 0 NOT NULL,
	"sold" integer DEFAULT 0 NOT NULL,
	"overbook_allowance" integer DEFAULT 0 NOT NULL,
	"stop_sell" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_type_inventory_room_type_id_stay_date_pk" PRIMARY KEY("room_type_id","stay_date"),
	CONSTRAINT "room_type_inventory_physical" CHECK ("room_type_inventory"."physical" >= 0),
	CONSTRAINT "room_type_inventory_allowance" CHECK ("room_type_inventory"."overbook_allowance" between 0 and 99),
	CONSTRAINT "room_type_inventory_capacity" CHECK (
      "room_type_inventory"."sold" >= 0
      and "room_type_inventory"."out_of_order" >= 0
      and "room_type_inventory"."sold" <= "room_type_inventory"."physical" - "room_type_inventory"."out_of_order" + "room_type_inventory"."overbook_allowance")
);
--> statement-breakpoint
ALTER TABLE "room_type_inventory" ADD CONSTRAINT "room_type_inventory_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_type_inventory_property_date_idx" ON "room_type_inventory" USING btree ("property_id","stay_date");