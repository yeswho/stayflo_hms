CREATE TYPE "public"."payment_intent_status" AS ENUM('created', 'pending', 'succeeded', 'failed', 'expired', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('khalti', 'fonepay');--> statement-breakpoint
CREATE TABLE "payment_gateway" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"test_mode" boolean DEFAULT true NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_gateway_property_unique" UNIQUE("property_id","provider")
);
--> statement-breakpoint
CREATE TABLE "payment_intent" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folio_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" "payment_intent_status" DEFAULT 'created' NOT NULL,
	"test_mode" boolean NOT NULL,
	"provider_ref" text,
	"payment_url" text,
	"expires_at" timestamp with time zone,
	"transaction_id" text,
	"failure" text,
	"raw" jsonb,
	"payment_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_intent_provider_ref_unique" UNIQUE("provider","provider_ref"),
	CONSTRAINT "payment_intent_payment_unique" UNIQUE("payment_id"),
	CONSTRAINT "payment_intent_amount" CHECK ("payment_intent"."amount_minor" > 0),
	CONSTRAINT "payment_intent_succeeded" CHECK (("payment_intent"."status" = 'succeeded' or "payment_intent"."status" = 'refunded') = ("payment_intent"."payment_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "property_secret" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"ciphertext" text NOT NULL,
	"key_version" smallint NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_secret_name_unique" UNIQUE("property_id","name"),
	CONSTRAINT "property_secret_name" CHECK ("property_secret"."name" ~ '^[a-z_]+\.[a-z_]+$')
);
--> statement-breakpoint
ALTER TABLE "payment_gateway" ADD CONSTRAINT "payment_gateway_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intent" ADD CONSTRAINT "payment_intent_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intent" ADD CONSTRAINT "payment_intent_payment_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_secret" ADD CONSTRAINT "property_secret_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_intent_folio_idx" ON "payment_intent" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "payment_intent_open_idx" ON "payment_intent" USING btree ("status") WHERE "payment_intent"."status" in ('created', 'pending');--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intent_unique" ON "payment" USING btree ("payment_intent_id") WHERE "payment"."payment_intent_id" is not null;