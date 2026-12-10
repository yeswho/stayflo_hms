CREATE TABLE "room_qr" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"room_id" uuid PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"rotated_at" timestamp with time zone,
	"rotated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_qr_token_unique" UNIQUE("token"),
	CONSTRAINT "room_qr_token" CHECK ("room_qr"."token" ~ '^[A-Za-z0-9_-]{43}$')
);
--> statement-breakpoint
ALTER TABLE "room_qr" ADD CONSTRAINT "room_qr_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;