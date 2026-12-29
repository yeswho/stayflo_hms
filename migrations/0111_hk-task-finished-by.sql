ALTER TABLE "hk_task" ADD COLUMN "finished_by" text;--> statement-breakpoint
ALTER TABLE "hk_task" ADD COLUMN "finished_on_board" boolean DEFAULT false NOT NULL;