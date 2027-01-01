CREATE TABLE "equipment_item" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"quantity" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_item_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "equipment_item_name" CHECK (length(trim("equipment_item"."name")) between 2 and 60 and ("equipment_item"."name_ne" is null or length(trim("equipment_item"."name_ne")) between 1 and 60)),
	CONSTRAINT "equipment_item_quantity" CHECK ("equipment_item"."quantity" between 1 and 9999)
);
--> statement-breakpoint
CREATE TABLE "event_session_equipment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "event_session_equipment_session_id_item_id_pk" PRIMARY KEY("session_id","item_id"),
	CONSTRAINT "event_session_equipment_quantity" CHECK ("event_session_equipment"."quantity" between 1 and 9999)
);
--> statement-breakpoint
ALTER TABLE "event_session" ADD CONSTRAINT "event_session_org_property_id_unique" UNIQUE("org_id","property_id","id");--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "equipment_item" ADD CONSTRAINT "equipment_item_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_session_equipment" ADD CONSTRAINT "event_session_equipment_session_fk" FOREIGN KEY ("org_id","property_id","session_id") REFERENCES "public"."event_session"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_session_equipment" ADD CONSTRAINT "event_session_equipment_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."equipment_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_item_property_name_unique" ON "equipment_item" USING btree ("property_id",lower("name"));--> statement-breakpoint
CREATE INDEX "event_session_equipment_item_idx" ON "event_session_equipment" USING btree ("item_id");--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_event_fk" FOREIGN KEY ("org_id","property_id","event_id") REFERENCES "public"."event"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_event_idx" ON "expense" USING btree ("event_id") WHERE "expense"."event_id" is not null;--> statement-breakpoint
CREATE INDEX "purchase_bill_line_event_idx" ON "purchase_bill_line" USING btree ("event_id") WHERE "purchase_bill_line"."event_id" is not null;--> statement-breakpoint
ALTER TABLE "purchase_bill_line" ADD CONSTRAINT "purchase_bill_line_event" CHECK ("purchase_bill_line"."event_id" is null or "purchase_bill_line"."stock_item_id" is null);