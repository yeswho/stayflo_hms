ALTER TABLE "reservation" ADD COLUMN "no_show_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "cancellation_fee_minor" bigint;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_no_show" CHECK (("reservation"."status" = 'no_show') = ("reservation"."no_show_at" is not null));--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_fee" CHECK ("reservation"."cancellation_fee_minor" is null or ("reservation"."cancellation_fee_minor" >= 0 and "reservation"."status" in ('cancelled', 'no_show')));