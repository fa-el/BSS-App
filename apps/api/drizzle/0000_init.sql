CREATE TABLE "participants" (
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
CREATE TABLE "transaction_calculation_results" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"transaction_participant_id" bigint NOT NULL,
	"participant_name_snapshot" varchar(100) NOT NULL,
	"subtotal" bigint NOT NULL,
	"percentage_raw" numeric(12, 8) NOT NULL,
	"percentage_rounded" integer NOT NULL,
	"promo_allocation" bigint NOT NULL,
	"final_amount" bigint NOT NULL,
	"calculation_version" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transaction_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"action" varchar(30) NOT NULL,
	"note" text,
	"payload" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint
);
--> statement-breakpoint
CREATE TABLE "transaction_item_allocations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_item_id" bigint NOT NULL,
	"transaction_participant_id" bigint NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "transaction_item_allocations_qty_chk" CHECK ("transaction_item_allocations"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transaction_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"item_name" varchar(150) NOT NULL,
	"unit_price" bigint NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	"deleted_at" timestamp with time zone,
	"deleted_by" bigint,
	CONSTRAINT "transaction_items_unit_price_chk" CHECK ("transaction_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transaction_participants" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"participant_id" bigint NOT NULL,
	"participant_name_snapshot" varchar(100) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_code" varchar(50) NOT NULL,
	"name" varchar(150) NOT NULL,
	"transaction_date" date NOT NULL,
	"merchant" varchar(150),
	"final_price" bigint DEFAULT 0 NOT NULL,
	"parking_amount" bigint DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'DRAFT' NOT NULL,
	"notes" text,
	"total_item_amount" bigint,
	"promo_parking" bigint,
	"total_final_amount" bigint,
	"reconciliation_difference" bigint,
	"finalized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	"deleted_at" timestamp with time zone,
	"deleted_by" bigint,
	CONSTRAINT "transactions_transaction_code_unique" UNIQUE("transaction_code"),
	CONSTRAINT "transactions_final_price_chk" CHECK ("transactions"."final_price" >= 0),
	CONSTRAINT "transactions_parking_chk" CHECK ("transactions"."parking_amount" >= 0),
	CONSTRAINT "transactions_status_chk" CHECK ("transactions"."status" in ('DRAFT', 'FINALIZED'))
);
--> statement-breakpoint
ALTER TABLE "transaction_calculation_results" ADD CONSTRAINT "results_transaction_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_calculation_results" ADD CONSTRAINT "results_participant_fk" FOREIGN KEY ("transaction_participant_id") REFERENCES "public"."transaction_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_item_allocations" ADD CONSTRAINT "allocations_item_fk" FOREIGN KEY ("transaction_item_id") REFERENCES "public"."transaction_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_item_allocations" ADD CONSTRAINT "allocations_participant_fk" FOREIGN KEY ("transaction_participant_id") REFERENCES "public"."transaction_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_items" ADD CONSTRAINT "transaction_items_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_participants" ADD CONSTRAINT "transaction_participants_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_participants" ADD CONSTRAINT "transaction_participants_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participants_name_idx" ON "participants" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_calculation_results_uq" ON "transaction_calculation_results" USING btree ("transaction_id","transaction_participant_id");--> statement-breakpoint
CREATE INDEX "transaction_events_transaction_idx" ON "transaction_events" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_item_allocations_uq" ON "transaction_item_allocations" USING btree ("transaction_item_id","transaction_participant_id");--> statement-breakpoint
CREATE INDEX "transaction_item_allocations_tp_idx" ON "transaction_item_allocations" USING btree ("transaction_participant_id");--> statement-breakpoint
CREATE INDEX "transaction_items_transaction_idx" ON "transaction_items" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_participants_uq" ON "transaction_participants" USING btree ("transaction_id","participant_id");--> statement-breakpoint
CREATE INDEX "transaction_participants_participant_idx" ON "transaction_participants" USING btree ("participant_id");--> statement-breakpoint
CREATE INDEX "transactions_date_idx" ON "transactions" USING btree ("transaction_date");--> statement-breakpoint
CREATE INDEX "transactions_status_idx" ON "transactions" USING btree ("status");