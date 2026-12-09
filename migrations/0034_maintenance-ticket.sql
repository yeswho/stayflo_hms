CREATE TYPE "public"."maintenance_priority" AS ENUM('low', 'normal', 'high', 'urgent');
--> statement-breakpoint
CREATE TYPE "public"."maintenance_status" AS ENUM('open', 'in_progress', 'resolved', 'closed');
--> statement-breakpoint
CREATE TABLE "maintenance_ticket" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid,
	"asset" text,
	"title" text NOT NULL,
	"description" text,
	"priority" "maintenance_priority" DEFAULT 'normal' NOT NULL,
	"status" "maintenance_status" DEFAULT 'open' NOT NULL,
	"assigned_to" text,
	"block_assignment_id" uuid,
	"hk_task_id" uuid,
	"created_by" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_ticket_hk_task_unique" UNIQUE("hk_task_id"),
	CONSTRAINT "maintenance_ticket_target" CHECK ("maintenance_ticket"."room_id" is not null or "maintenance_ticket"."asset" is not null),
	CONSTRAINT "maintenance_ticket_block_room" CHECK ("maintenance_ticket"."block_assignment_id" is null or "maintenance_ticket"."room_id" is not null),
	CONSTRAINT "maintenance_ticket_title" CHECK (length(trim("maintenance_ticket"."title")) between 3 and 120),
	CONSTRAINT "maintenance_ticket_resolved" CHECK ("maintenance_ticket"."status" <> 'resolved' or "maintenance_ticket"."resolved_at" is not null),
	CONSTRAINT "maintenance_ticket_closed" CHECK (("maintenance_ticket"."status" = 'closed') = ("maintenance_ticket"."closed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "room_assignment" ADD CONSTRAINT "room_assignment_org_property_id_unique" UNIQUE("org_id","property_id","id");
--> statement-breakpoint
ALTER TABLE "hk_task" ADD CONSTRAINT "hk_task_org_property_id_unique" UNIQUE("org_id","property_id","id");
--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_block_fk" FOREIGN KEY ("org_id","property_id","block_assignment_id") REFERENCES "public"."room_assignment"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_hk_task_fk" FOREIGN KEY ("org_id","property_id","hk_task_id") REFERENCES "public"."hk_task"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "maintenance_ticket_property_status_idx" ON "maintenance_ticket" USING btree ("property_id","status");