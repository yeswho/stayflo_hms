CREATE TABLE "daily_stat" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"rooms_available" integer NOT NULL,
	"rooms_sold" integer NOT NULL,
	"room_revenue_minor" bigint NOT NULL,
	"occupancy_bps" integer NOT NULL,
	"adr_minor" bigint NOT NULL,
	"revpar_minor" bigint NOT NULL,
	"arrivals" integer NOT NULL,
	"departures" integer NOT NULL,
	"no_shows" integer NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_stat_property_id_business_date_pk" PRIMARY KEY("property_id","business_date"),
	CONSTRAINT "daily_stat_counts" CHECK ("daily_stat"."rooms_available" >= 0 and "daily_stat"."rooms_sold" >= 0 and "daily_stat"."arrivals" >= 0 and "daily_stat"."departures" >= 0 and "daily_stat"."no_shows" >= 0 and "daily_stat"."occupancy_bps" >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_stat" ADD CONSTRAINT "daily_stat_day_fk" FOREIGN KEY ("property_id","business_date") REFERENCES "public"."business_day"("property_id","business_date") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_stat" ADD CONSTRAINT "daily_stat_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;