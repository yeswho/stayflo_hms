CREATE TYPE "public"."stock_requisition_status" AS ENUM('open', 'part_issued', 'issued', 'closed');--> statement-breakpoint
ALTER TYPE "public"."report_name" ADD VALUE 'food_cost';--> statement-breakpoint
CREATE TABLE "recipe" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"portions" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recipe_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "recipe_portions" CHECK ("recipe"."portions" between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "recipe_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "recipe_line_recipe_id_item_id_pk" PRIMARY KEY("recipe_id","item_id"),
	CONSTRAINT "recipe_line_quantity" CHECK ("recipe_line"."quantity_milli" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_requisition" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"department" "stock_department" DEFAULT 'kitchen' NOT NULL,
	"status" "stock_requisition_status" DEFAULT 'open' NOT NULL,
	"note" text,
	"business_date" date NOT NULL,
	"requested_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_issued_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	CONSTRAINT "stock_requisition_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "stock_requisition_note" CHECK ("stock_requisition"."note" is null or length(trim("stock_requisition"."note")) between 1 and 300),
	CONSTRAINT "stock_requisition_closed" CHECK (("stock_requisition"."status" = 'closed') = ("stock_requisition"."closed_at" is not null) and ("stock_requisition"."closed_at" is null) = ("stock_requisition"."closed_by" is null) and ("stock_requisition"."closed_at" is null) = ("stock_requisition"."close_reason" is null) and ("stock_requisition"."close_reason" is null or length(trim("stock_requisition"."close_reason")) between 2 and 200)),
	CONSTRAINT "stock_requisition_issued" CHECK ("stock_requisition"."status" not in ('part_issued', 'issued') or "stock_requisition"."last_issued_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "stock_requisition_line" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"requisition_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"requested_milli" bigint NOT NULL,
	"issued_milli" bigint DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "stock_requisition_line_requisition_id_item_id_pk" PRIMARY KEY("requisition_id","item_id"),
	CONSTRAINT "stock_requisition_line_quantities" CHECK ("stock_requisition_line"."requested_milli" > 0 and "stock_requisition_line"."issued_milli" between 0 and "stock_requisition_line"."requested_milli")
);
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "requisition_id" uuid;--> statement-breakpoint
ALTER TABLE "recipe" ADD CONSTRAINT "recipe_menu_item_fk" FOREIGN KEY ("org_id","property_id","menu_item_id") REFERENCES "public"."menu_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_recipe_fk" FOREIGN KEY ("org_id","property_id","recipe_id") REFERENCES "public"."recipe"("org_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_requisition" ADD CONSTRAINT "stock_requisition_store_fk" FOREIGN KEY ("org_id","property_id","store_id") REFERENCES "public"."store"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_requisition_line" ADD CONSTRAINT "stock_requisition_line_requisition_fk" FOREIGN KEY ("org_id","property_id","requisition_id") REFERENCES "public"."stock_requisition"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_requisition_line" ADD CONSTRAINT "stock_requisition_line_item_fk" FOREIGN KEY ("org_id","property_id","item_id") REFERENCES "public"."stock_item"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_menu_item_unique" ON "recipe" USING btree ("menu_item_id");--> statement-breakpoint
CREATE INDEX "recipe_line_item_idx" ON "recipe_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "stock_requisition_status_idx" ON "stock_requisition" USING btree ("property_id","status","created_at");--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_requisition_fk" FOREIGN KEY ("org_id","property_id","requisition_id") REFERENCES "public"."stock_requisition"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_requisition" CHECK ("stock_movement"."requisition_id" is null or "stock_movement"."kind" = 'issue');