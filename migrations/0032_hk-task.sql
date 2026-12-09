CREATE TYPE "public"."hk_task_status" AS ENUM('pending', 'in_progress', 'done', 'inspected', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."hk_task_type" AS ENUM('departure', 'stayover', 'inspection', 'turndown');--> statement-breakpoint
CREATE TABLE "hk_task" (
	"org_id" text NOT NULL,
	"property_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"type" "hk_task_type" NOT NULL,
	"assigned_to" text,
	"status" "hk_task_status" DEFAULT 'pending' NOT NULL,
	"notes" text,
	"issue" text,
	"issue_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hk_task_room_date_type_unique" UNIQUE("room_id","business_date","type"),
	CONSTRAINT "hk_task_started" CHECK ("hk_task"."status" = 'pending' or "hk_task"."status" = 'skipped' or "hk_task"."started_at" is not null),
	CONSTRAINT "hk_task_finished" CHECK (("hk_task"."status" in ('done', 'inspected')) = ("hk_task"."finished_at" is not null)),
	CONSTRAINT "hk_task_issue" CHECK (("hk_task"."issue" is null) = ("hk_task"."issue_at" is null) and ("hk_task"."issue" is null or length("hk_task"."issue") between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "hk_task" ADD CONSTRAINT "hk_task_room_fk" FOREIGN KEY ("org_id","property_id","room_id") REFERENCES "public"."room"("org_id","property_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hk_task_property_date_assignee_idx" ON "hk_task" USING btree ("property_id","business_date","assigned_to");