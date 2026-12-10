CREATE TYPE "public"."guest_attempt_kind" AS ENUM('verify', 'order');--> statement-breakpoint
ALTER TYPE "public"."audit_actor_type" ADD VALUE 'guest';--> statement-breakpoint
CREATE TABLE "guest_access_attempt" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"ip_hash" text NOT NULL,
	"kind" "guest_attempt_kind" NOT NULL,
	"ok" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guest_access_attempt" ADD CONSTRAINT "guest_access_attempt_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guest_access_attempt_room_idx" ON "guest_access_attempt" USING btree ("property_id","room_id","created_at");--> statement-breakpoint
CREATE INDEX "guest_access_attempt_ip_idx" ON "guest_access_attempt" USING btree ("property_id","ip_hash","created_at");