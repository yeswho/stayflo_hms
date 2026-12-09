CREATE TYPE "public"."property_role" AS ENUM('general_manager', 'front_office_manager', 'front_desk', 'hk_supervisor', 'hk_attendant', 'accountant', 'night_auditor', 'revenue_manager', 'read_only');--> statement-breakpoint
CREATE TABLE "property_member" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" "property_role" NOT NULL,
	"granted_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_member_property_id_user_id_pk" PRIMARY KEY("property_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "property_member" ADD CONSTRAINT "property_member_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_member" ADD CONSTRAINT "property_member_org_id_user_id_org_member_org_id_user_id_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."org_member"("org_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "property_member_org_user_idx" ON "property_member" USING btree ("org_id","user_id");