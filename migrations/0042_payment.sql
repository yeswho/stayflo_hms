CREATE TYPE "public"."payment_kind" AS ENUM('payment', 'refund');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('cash', 'card_terminal', 'bank', 'khalti', 'fonepay', 'other');--> statement-breakpoint
CREATE TABLE "payment" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folio_id" uuid NOT NULL,
	"kind" "payment_kind" NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"original_amount_minor" bigint,
	"original_currency" text,
	"fx_rate" numeric(18, 6),
	"reference" text,
	"card_last4" text,
	"refunds_payment_id" uuid,
	"reason" text,
	"payment_intent_id" uuid,
	"posting_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_posting_unique" UNIQUE("posting_id"),
	CONSTRAINT "payment_amount" CHECK ("payment"."amount_minor" > 0),
	CONSTRAINT "payment_fx" CHECK (("payment"."original_amount_minor" is null and "payment"."original_currency" is null and "payment"."fx_rate" is null) or ("payment"."original_amount_minor" > 0 and "payment"."original_currency" <> "payment"."currency" and "payment"."fx_rate" > 0)),
	CONSTRAINT "payment_card_last4" CHECK ("payment"."card_last4" is null or "payment"."card_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "payment_refund" CHECK ("payment"."kind" = 'refund' or ("payment"."refunds_payment_id" is null and "payment"."reason" is null)),
	CONSTRAINT "payment_refund_reason" CHECK ("payment"."kind" = 'payment' or length(trim("payment"."reason")) >= 3)
);
--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_folio_fk" FOREIGN KEY ("org_id","property_id","folio_id") REFERENCES "public"."folio"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_posting_fk" FOREIGN KEY ("posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_refunds_fk" FOREIGN KEY ("refunds_payment_id") REFERENCES "public"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_folio_idx" ON "payment" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "payment_refunds_idx" ON "payment" USING btree ("refunds_payment_id") WHERE "payment"."refunds_payment_id" is not null;