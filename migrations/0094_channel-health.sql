ALTER TABLE "channel_connection" ADD COLUMN "error_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation" ADD COLUMN "channel" text;--> statement-breakpoint
-- A connection already failing has been since its last check at the latest
UPDATE "channel_connection" SET "error_since" = coalesce("last_checked_at", "updated_at") WHERE "status" = 'error';--> statement-breakpoint
ALTER TABLE "channel_connection" ADD CONSTRAINT "channel_connection_error_since" CHECK (("channel_connection"."status" = 'error') = ("channel_connection"."error_since" is not null));--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_channel" CHECK ("reservation"."channel" is null or length("reservation"."channel") between 1 and 100);