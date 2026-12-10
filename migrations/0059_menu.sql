CREATE TABLE "menu_category" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ne" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_category_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "menu_category_name" CHECK (length(trim("menu_category"."name")) between 1 and 60),
	CONSTRAINT "menu_category_name_ne" CHECK ("menu_category"."name_ne" is null or length(trim("menu_category"."name_ne")) between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "menu_item" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"name_ne" text,
	"description" text DEFAULT '' NOT NULL,
	"description_ne" text,
	"charge_code_id" uuid NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"avg_prep_minutes" smallint DEFAULT 15 NOT NULL,
	"is_veg" boolean DEFAULT false NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_item_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "menu_item_property_code_unique" UNIQUE("property_id","code"),
	CONSTRAINT "menu_item_code" CHECK ("menu_item"."code" is null or "menu_item"."code" ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
	CONSTRAINT "menu_item_name" CHECK (length(trim("menu_item"."name")) between 1 and 80),
	CONSTRAINT "menu_item_name_ne" CHECK ("menu_item"."name_ne" is null or length(trim("menu_item"."name_ne")) between 1 and 80),
	CONSTRAINT "menu_item_description" CHECK (length("menu_item"."description") <= 300 and ("menu_item"."description_ne" is null or length("menu_item"."description_ne") <= 300)),
	CONSTRAINT "menu_item_price" CHECK ("menu_item"."price_minor" > 0),
	CONSTRAINT "menu_item_currency" CHECK ("menu_item"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "menu_item_prep" CHECK ("menu_item"."avg_prep_minutes" between 0 and 240)
);
--> statement-breakpoint
ALTER TABLE "menu_category" ADD CONSTRAINT "menu_category_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_category_fk" FOREIGN KEY ("org_id","property_id","category_id") REFERENCES "public"."menu_category"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_charge_code_fk" FOREIGN KEY ("org_id","property_id","charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_category_property_name_unique" ON "menu_category" USING btree ("property_id",lower("name"));