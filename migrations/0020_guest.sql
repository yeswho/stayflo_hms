CREATE TYPE "public"."id_doc_type" AS ENUM('citizenship', 'passport', 'driving_licence', 'national_id', 'voter_id', 'other');--> statement-breakpoint
CREATE TABLE "guest" (
	"org_id" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	"nationality" text,
	"id_doc_type" "id_doc_type",
	"id_doc_number" text,
	"passport_no" text,
	"visa_no" text,
	"dob" date,
	"address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"company" text,
	"notes" text,
	"vip" boolean DEFAULT false NOT NULL,
	"marketing_consent" boolean DEFAULT false NOT NULL,
	"import_batch_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "guest_first_name" CHECK (length(btrim("guest"."first_name")) between 1 and 100),
	CONSTRAINT "guest_email_format" CHECK ("guest"."email" is null or ("guest"."email" = lower("guest"."email") and "guest"."email" ~ '^[^@\s]+@[^@\s]+$')),
	CONSTRAINT "guest_phone_format" CHECK ("guest"."phone" is null or "guest"."phone" ~ '^\+?[0-9]{6,15}$'),
	CONSTRAINT "guest_nationality_format" CHECK ("guest"."nationality" is null or "guest"."nationality" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "guest" ADD CONSTRAINT "guest_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guest_org_created_idx" ON "guest" USING btree ("org_id","created_at");