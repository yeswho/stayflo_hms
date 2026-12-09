CREATE TYPE "public"."job_run_status" AS ENUM('running', 'succeeded', 'failed', 'dead');--> statement-breakpoint
CREATE TABLE "job_run" (
	"idempotency_key" text PRIMARY KEY NOT NULL,
	"org_id" text,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "job_run_status" DEFAULT 'running' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text DEFAULT nullif(current_setting('app.org_id', true), ''),
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" text,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "job_run_dead_idx" ON "job_run" USING btree ("updated_at") WHERE "job_run"."status" = 'dead';--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("available_at") WHERE "outbox"."dispatched_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_dedupe_unique" ON "outbox" USING btree (coalesce("org_id", ''),"topic","dedupe_key") WHERE "outbox"."dedupe_key" is not null;