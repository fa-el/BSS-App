CREATE TABLE "applications" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(100) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	"deleted_at" timestamp with time zone,
	"deleted_by" bigint
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "application_id" bigint;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "application_id" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_name_uq" ON "applications" USING btree (lower("name")) WHERE "applications"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stores_application_idx" ON "stores" USING btree ("application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stores_name_application_uq" ON "stores" USING btree (lower("name"),coalesce("application_id", 0)) WHERE "stores"."deleted_at" is null;