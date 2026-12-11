CREATE TYPE "public"."import_batch_status" AS ENUM('uploaded', 'parsing', 'parsed', 'validating', 'validated', 'committing', 'committed', 'rolling_back', 'rolled_back', 'failed', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."import_entity" AS ENUM('rooms', 'guests', 'reservations', 'menu_items');--> statement-breakpoint
CREATE TYPE "public"."import_file_format" AS ENUM('csv', 'xlsx');--> statement-breakpoint
CREATE TYPE "public"."import_row_status" AS ENUM('pending', 'valid', 'invalid', 'committed', 'skipped', 'rolled_back');--> statement-breakpoint
CREATE TABLE "import_batch" (
	"org_id" text NOT NULL,
	"property_id" uuid,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" "import_entity" NOT NULL,
	"status" "import_batch_status" DEFAULT 'uploaded' NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"file_format" "import_file_format" NOT NULL,
	"file_bytes" integer NOT NULL,
	"template_id" uuid,
	"mapping" jsonb,
	"columns" jsonb,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_batch_org_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "import_batch_property_scope" CHECK (("import_batch"."entity" = 'guests') = ("import_batch"."property_id" is null)),
	CONSTRAINT "import_batch_file_name" CHECK (length("import_batch"."file_name") between 1 and 255),
	CONSTRAINT "import_batch_file_bytes" CHECK ("import_batch"."file_bytes" > 0),
	CONSTRAINT "import_batch_failed_error" CHECK (("import_batch"."status" = 'failed') = ("import_batch"."error" is not null))
);
--> statement-breakpoint
CREATE TABLE "import_row" (
	"org_id" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"mapped" jsonb,
	"status" "import_row_status" DEFAULT 'pending' NOT NULL,
	"errors" jsonb,
	"target_id" uuid,
	CONSTRAINT "import_row_batch_id_row_no_pk" PRIMARY KEY("batch_id","row_no"),
	CONSTRAINT "import_row_no" CHECK ("import_row"."row_no" >= 2)
);
--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_org_id_property_id_property_org_id_id_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_row" ADD CONSTRAINT "import_row_org_id_batch_id_import_batch_org_id_id_fk" FOREIGN KEY ("org_id","batch_id") REFERENCES "public"."import_batch"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_batch_org_created_idx" ON "import_batch" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "import_row_batch_status_idx" ON "import_row" USING btree ("batch_id","status");