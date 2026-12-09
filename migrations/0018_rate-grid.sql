CREATE TABLE "rate_price" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"stay_date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"extra_adult_minor" bigint DEFAULT 0 NOT NULL,
	"extra_child_minor" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_price_rate_plan_id_room_type_id_stay_date_pk" PRIMARY KEY("rate_plan_id","room_type_id","stay_date"),
	CONSTRAINT "rate_price_amounts" CHECK ("rate_price"."amount_minor" > 0 and "rate_price"."extra_adult_minor" >= 0 and "rate_price"."extra_child_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rate_restriction" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rate_plan_id" uuid,
	"room_type_id" uuid,
	"stay_date" date NOT NULL,
	"min_los" integer,
	"max_los" integer,
	"cta" boolean DEFAULT false NOT NULL,
	"ctd" boolean DEFAULT false NOT NULL,
	"stop_sell" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_restriction_scope_night_unique" UNIQUE NULLS NOT DISTINCT("property_id","rate_plan_id","room_type_id","stay_date"),
	CONSTRAINT "rate_restriction_los" CHECK (
      ("rate_restriction"."min_los" is null or "rate_restriction"."min_los" between 1 and 365)
      and ("rate_restriction"."max_los" is null or "rate_restriction"."max_los" between 1 and 365)
      and ("rate_restriction"."min_los" is null or "rate_restriction"."max_los" is null or "rate_restriction"."min_los" <= "rate_restriction"."max_los")),
	CONSTRAINT "rate_restriction_not_empty" CHECK ("rate_restriction"."min_los" is not null or "rate_restriction"."max_los" is not null or "rate_restriction"."cta" or "rate_restriction"."ctd" or "rate_restriction"."stop_sell")
);
--> statement-breakpoint
ALTER TABLE "rate_price" ADD CONSTRAINT "rate_price_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_price" ADD CONSTRAINT "rate_price_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_restriction" ADD CONSTRAINT "rate_restriction_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_restriction" ADD CONSTRAINT "rate_restriction_rate_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_restriction" ADD CONSTRAINT "rate_restriction_room_type_fk" FOREIGN KEY ("org_id","property_id","room_type_id") REFERENCES "public"."room_type"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rate_price_property_date_idx" ON "rate_price" USING btree ("property_id","stay_date");--> statement-breakpoint
CREATE INDEX "rate_restriction_property_date_idx" ON "rate_restriction" USING btree ("property_id","stay_date");