CREATE TABLE "routing_rule" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"match_category" text,
	"match_charge_code_id" uuid,
	"target_folio_id" uuid NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routing_rule_match" CHECK ("routing_rule"."match_category" is null or "routing_rule"."match_charge_code_id" is null),
	CONSTRAINT "routing_rule_category" CHECK ("routing_rule"."match_category" is null or "routing_rule"."match_category" in ('room', 'fnb', 'misc', 'service_charge', 'tax', 'payment')),
	CONSTRAINT "routing_rule_dates" CHECK ("routing_rule"."valid_from" is null or "routing_rule"."valid_to" is null or "routing_rule"."valid_from" < "routing_rule"."valid_to")
);
--> statement-breakpoint
ALTER TABLE "folio_posting" ADD COLUMN "transfer_id" uuid;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD COLUMN "moves_posting_id" uuid;--> statement-breakpoint
ALTER TABLE "folio" ADD CONSTRAINT "folio_reservation_id_unique" UNIQUE("org_id","property_id","reservation_id","id");--> statement-breakpoint
ALTER TABLE "routing_rule" ADD CONSTRAINT "routing_rule_target_fk" FOREIGN KEY ("org_id","property_id","reservation_id","target_folio_id") REFERENCES "public"."folio"("org_id","property_id","reservation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_rule" ADD CONSTRAINT "routing_rule_charge_code_fk" FOREIGN KEY ("org_id","property_id","match_charge_code_id") REFERENCES "public"."charge_code"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "routing_rule_reservation_idx" ON "routing_rule" USING btree ("reservation_id");--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_moves_fk" FOREIGN KEY ("moves_posting_id") REFERENCES "public"."folio_posting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folio_posting_transfer_idx" ON "folio_posting" USING btree ("transfer_id") WHERE "folio_posting"."transfer_id" is not null;--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_moves_unique" UNIQUE("moves_posting_id");--> statement-breakpoint
ALTER TABLE "folio_posting" ADD CONSTRAINT "folio_posting_transfer" CHECK (("folio_posting"."moves_posting_id" is null or "folio_posting"."transfer_id" is not null) and ("folio_posting"."transfer_id" is null) = ("folio_posting"."source" <> 'transfer'));