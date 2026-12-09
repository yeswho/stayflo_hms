CREATE TYPE "public"."hk_status" AS ENUM('clean', 'dirty', 'inspected', 'pickup');--> statement-breakpoint
CREATE TYPE "public"."room_service_status" AS ENUM('in_service', 'out_of_order', 'out_of_service');--> statement-breakpoint
CREATE TABLE "room" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_type_id" uuid NOT NULL,
	"number" text NOT NULL,
	"floor" text,
	"hk_status" "hk_status" DEFAULT 'clean' NOT NULL,
	"service_status" "room_service_status" DEFAULT 'in_service' NOT NULL,
	"features" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_property_id_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "room_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "room_number_format" CHECK ("room"."number" ~ '^[A-Z0-9][A-Z0-9-]{0,9}$')
);
--> statement-breakpoint
CREATE TABLE "room_type" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"base_occupancy" smallint NOT NULL,
	"max_occupancy" smallint NOT NULL,
	"max_adults" smallint NOT NULL,
	"max_children" smallint DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_type_property_id_code_unique" UNIQUE("property_id","code"),
	CONSTRAINT "room_type_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "room_type_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "room_type_code_format" CHECK ("room_type"."code" ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'),
	CONSTRAINT "room_type_occupancy" CHECK (
      "room_type"."max_occupancy" between 1 and 20
      and "room_type"."base_occupancy" between 1 and "room_type"."max_occupancy"
      and "room_type"."max_adults" between 1 and "room_type"."max_occupancy"
      and "room_type"."max_children" between 0 and "room_type"."max_occupancy" - 1)
);
--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_type" ADD CONSTRAINT "room_type_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_room_type_id_idx" ON "room" USING btree ("room_type_id");