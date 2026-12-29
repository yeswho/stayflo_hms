CREATE TYPE "public"."partner_member_status" AS ENUM('invited', 'active', 'revoked');--> statement-breakpoint
ALTER TYPE "public"."company_account_kind" ADD VALUE 'agency';--> statement-breakpoint
ALTER TYPE "public"."reservation_source" ADD VALUE 'portal';--> statement-breakpoint
ALTER TYPE "public"."audit_actor_type" ADD VALUE 'partner';--> statement-breakpoint
CREATE TABLE "partner_member" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_account_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"user_id" text,
	"status" "partner_member_status" DEFAULT 'invited' NOT NULL,
	"invited_by" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_member_org_property_id_unique" UNIQUE("org_id","property_id","id"),
	CONSTRAINT "partner_member_email" CHECK ("partner_member"."email" = lower("partner_member"."email") and "partner_member"."email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
	CONSTRAINT "partner_member_name" CHECK (length(trim("partner_member"."name")) between 1 and 120),
	CONSTRAINT "partner_member_claimed" CHECK (("partner_member"."status" = 'invited') = ("partner_member"."user_id" is null) or "partner_member"."status" = 'revoked'),
	CONSTRAINT "partner_member_revoked" CHECK (("partner_member"."status" = 'revoked') = ("partner_member"."revoked_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "rate_plan_account" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"company_account_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_plan_account_rate_plan_id_company_account_id_pk" PRIMARY KEY("rate_plan_id","company_account_id")
);
--> statement-breakpoint
ALTER TABLE "email_log" DROP CONSTRAINT "email_log_kind";--> statement-breakpoint
ALTER TABLE "ar_item" ADD COLUMN "commission_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ar_write_off" ADD COLUMN "commission" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "company_account" ADD COLUMN "commission_bps" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_plan" ADD COLUMN "is_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "company_account_id" uuid;--> statement-breakpoint
ALTER TABLE "partner_member" ADD CONSTRAINT "partner_member_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_member" ADD CONSTRAINT "partner_member_account_fk" FOREIGN KEY ("org_id","property_id","company_account_id") REFERENCES "public"."company_account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_plan_account" ADD CONSTRAINT "rate_plan_account_plan_fk" FOREIGN KEY ("org_id","property_id","rate_plan_id") REFERENCES "public"."rate_plan"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_plan_account" ADD CONSTRAINT "rate_plan_account_account_fk" FOREIGN KEY ("org_id","property_id","company_account_id") REFERENCES "public"."company_account"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_member_account_email_unique" ON "partner_member" USING btree ("company_account_id","email");--> statement-breakpoint
CREATE INDEX "partner_member_user_idx" ON "partner_member" USING btree ("user_id") WHERE "partner_member"."user_id" is not null;--> statement-breakpoint
CREATE INDEX "partner_member_email_idx" ON "partner_member" USING btree ("email") WHERE "partner_member"."status" = 'invited';--> statement-breakpoint
CREATE INDEX "rate_plan_account_account_idx" ON "rate_plan_account" USING btree ("company_account_id");--> statement-breakpoint
CREATE INDEX "reservation_company_account_idx" ON "reservation" USING btree ("company_account_id","arrival") WHERE "reservation"."company_account_id" is not null;--> statement-breakpoint
ALTER TABLE "ar_item" ADD CONSTRAINT "ar_item_commission" CHECK ("ar_item"."commission_minor" >= 0 and "ar_item"."commission_minor" <= "ar_item"."amount_minor");--> statement-breakpoint
ALTER TABLE "company_account" ADD CONSTRAINT "company_account_commission" CHECK ("company_account"."commission_bps" between 0 and 5000 and ("company_account"."kind"::text = 'agency' or "company_account"."commission_bps" = 0));--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_kind" CHECK ("email_log"."kind" in ('booking_confirmed', 'booking_modified', 'booking_cancelled', 'staff_alert', 'statement', 'deposit_reminder', 'partner_invite'));--> statement-breakpoint
ALTER TABLE "rate_plan" ADD CONSTRAINT "rate_plan_private_offline" CHECK (not ("rate_plan"."is_private" and "rate_plan"."bookable_online"));