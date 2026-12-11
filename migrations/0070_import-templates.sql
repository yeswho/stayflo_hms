CREATE TABLE "import_template" (
	"org_id" text NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" "import_entity" NOT NULL,
	"name" text NOT NULL,
	"mapping" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_template_org_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "import_template_name" CHECK (length("import_template"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "import_template_name_unique" ON "import_template" USING btree ("org_id","entity",lower("name"));--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_org_id_template_id_import_template_org_id_id_fk" FOREIGN KEY ("org_id","template_id") REFERENCES "public"."import_template"("org_id","id") ON DELETE no action ON UPDATE no action;