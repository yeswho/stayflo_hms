CREATE TYPE "public"."business_day_status" AS ENUM('open', 'auditing', 'closed');--> statement-breakpoint
CREATE TABLE "business_day" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"status" "business_day_status" DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	CONSTRAINT "business_day_property_id_business_date_pk" PRIMARY KEY("property_id","business_date")
);
--> statement-breakpoint
ALTER TABLE "business_day" ADD CONSTRAINT "business_day_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_day_one_open_per_property" ON "business_day" USING btree ("property_id") WHERE "business_day"."status" in ('open', 'auditing');