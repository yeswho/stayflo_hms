CREATE TYPE "public"."storage_provider" AS ENUM('s3', 'backblaze', 'r2', 'other');--> statement-breakpoint
CREATE TABLE "storage_target" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"provider" "storage_provider" NOT NULL,
	"endpoint" text,
	"region" text NOT NULL,
	"bucket" text NOT NULL,
	"access_key_id" text NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"key_version" integer NOT NULL,
	"force_path_style" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_error" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "storage_target_id_format" CHECK ("storage_target"."id" ~ '^[a-z0-9][a-z0-9-]{1,30}$' and "storage_target"."id" <> 'env')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "storage_target_one_active" ON "storage_target" USING btree ("is_active") WHERE "storage_target"."is_active";