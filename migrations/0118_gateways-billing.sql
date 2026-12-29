ALTER TYPE "public"."payment_method" ADD VALUE 'stripe';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'razorpay';--> statement-breakpoint
ALTER TYPE "public"."payment_provider" ADD VALUE 'stripe';--> statement-breakpoint
ALTER TYPE "public"."payment_provider" ADD VALUE 'razorpay';--> statement-breakpoint
CREATE TABLE "plan_price" (
	"plan_code" text NOT NULL,
	"currency" char(3) NOT NULL,
	"price_minor" bigint NOT NULL,
	CONSTRAINT "plan_price_plan_code_currency_pk" PRIMARY KEY("plan_code","currency"),
	CONSTRAINT "plan_price_positive" CHECK ("plan_price"."price_minor" > 0),
	CONSTRAINT "plan_price_currency" CHECK ("plan_price"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "provider_customer" text;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "currency" char(3);--> statement-breakpoint
ALTER TABLE "plan_price" ADD CONSTRAINT "plan_price_plan_code_plan_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."plan"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_provider_ref_unique" ON "subscription" USING btree ("provider_ref");--> statement-breakpoint
CREATE INDEX "subscription_provider_customer_idx" ON "subscription" USING btree ("provider_customer");--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_stripe" CHECK ("subscription"."provider" <> 'stripe' or ("subscription"."provider_ref" is not null and "subscription"."currency" is not null));