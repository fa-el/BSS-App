import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const money = (name: string) => bigint(name, { mode: "number" });
const fk = (name: string) => bigint(name, { mode: "number" });

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: fk("created_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: fk("updated_by"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: fk("deleted_by"),
};

export const participants = pgTable(
  "participants",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...audit,
  },
  (t) => [index("participants_name_idx").on(t.name)],
);

/** Ordering source, e.g. Grab, Gojek, or a brand's own app (Fore). */
export const applications = pgTable(
  "applications",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...audit,
  },
  (t) => [uniqueIndex("applications_name_uq").on(sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`)],
);

/**
 * A store is a catalog for one ordering source: the same brand on different apps
 * (e.g. Fore via Grab vs. the Fore app) is a separate store with its own prices.
 */
export const stores = pgTable(
  "stores",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: varchar("name", { length: 150 }).notNull(),
    applicationId: fk("application_id").references(() => applications.id, { onDelete: "restrict" }),
    isActive: boolean("is_active").notNull().default(true),
    ...audit,
  },
  (t) => [
    index("stores_name_idx").on(t.name),
    index("stores_application_idx").on(t.applicationId),
    uniqueIndex("stores_name_application_uq")
      .on(sql`lower(${t.name})`, sql`coalesce(${t.applicationId}, 0)`)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/** Item catalog per store; transaction items are copied from here (name & price snapshot). */
export const storeItems = pgTable(
  "store_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: fk("store_id").notNull().references(() => stores.id, { onDelete: "restrict" }),
    itemName: varchar("item_name", { length: 150 }).notNull(),
    unitPrice: money("unit_price").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    ...audit,
  },
  (t) => [
    check("store_items_unit_price_chk", sql`${t.unitPrice} >= 0`),
    index("store_items_store_idx").on(t.storeId),
  ],
);

export const TRANSACTION_STATUS = ["DRAFT", "FINALIZED"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUS)[number];

export const transactions = pgTable(
  "transactions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionCode: varchar("transaction_code", { length: 50 }).notNull().unique(),
    name: varchar("name", { length: 150 }).notNull(),
    storeId: fk("store_id").references(() => stores.id, { onDelete: "restrict" }),
    // copied from the store like `name`, so finalized transactions keep their source app
    applicationId: fk("application_id").references(() => applications.id, { onDelete: "restrict" }),
    transactionDate: date("transaction_date", { mode: "string" }).notNull(),
    merchant: varchar("merchant", { length: 150 }),
    finalPrice: money("final_price").notNull().default(0),
    parkingAmount: money("parking_amount").notNull().default(0),
    status: varchar("status", { length: 20, enum: TRANSACTION_STATUS }).notNull().default("DRAFT"),
    notes: text("notes"),
    // snapshot summary, filled on finalize
    totalItemAmount: money("total_item_amount"),
    promoParking: money("promo_parking"),
    totalFinalAmount: money("total_final_amount"),
    reconciliationDifference: money("reconciliation_difference"),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    ...audit,
  },
  (t) => [
    check("transactions_final_price_chk", sql`${t.finalPrice} >= 0`),
    check("transactions_parking_chk", sql`${t.parkingAmount} >= 0`),
    check("transactions_status_chk", sql`${t.status} in ('DRAFT', 'FINALIZED')`),
    index("transactions_date_idx").on(t.transactionDate),
    index("transactions_status_idx").on(t.status),
    index("transactions_store_idx").on(t.storeId),
  ],
);

export const transactionParticipants = pgTable(
  "transaction_participants",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionId: fk("transaction_id").notNull().references(() => transactions.id, { onDelete: "restrict" }),
    participantId: fk("participant_id").notNull().references(() => participants.id, { onDelete: "restrict" }),
    participantNameSnapshot: varchar("participant_name_snapshot", { length: 100 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("transaction_participants_uq").on(t.transactionId, t.participantId),
    index("transaction_participants_participant_idx").on(t.participantId),
  ],
);

export const transactionItems = pgTable(
  "transaction_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionId: fk("transaction_id").notNull().references(() => transactions.id, { onDelete: "restrict" }),
    storeItemId: fk("store_item_id").references(() => storeItems.id, { onDelete: "restrict" }),
    itemName: varchar("item_name", { length: 150 }).notNull(),
    unitPrice: money("unit_price").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    ...audit,
  },
  (t) => [
    check("transaction_items_unit_price_chk", sql`${t.unitPrice} >= 0`),
    index("transaction_items_transaction_idx").on(t.transactionId),
  ],
);

export const transactionItemAllocations = pgTable(
  "transaction_item_allocations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionItemId: fk("transaction_item_id").notNull(),
    transactionParticipantId: fk("transaction_participant_id").notNull(),
    quantity: integer("quantity").notNull().default(0),
  },
  (t) => [
    foreignKey({ name: "allocations_item_fk", columns: [t.transactionItemId], foreignColumns: [transactionItems.id] }).onDelete("restrict"),
    foreignKey({ name: "allocations_participant_fk", columns: [t.transactionParticipantId], foreignColumns: [transactionParticipants.id] }).onDelete("restrict"),
    check("transaction_item_allocations_qty_chk", sql`${t.quantity} >= 0`),
    uniqueIndex("transaction_item_allocations_uq").on(t.transactionItemId, t.transactionParticipantId),
    index("transaction_item_allocations_tp_idx").on(t.transactionParticipantId),
  ],
);

export const transactionCalculationResults = pgTable(
  "transaction_calculation_results",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionId: fk("transaction_id").notNull(),
    transactionParticipantId: fk("transaction_participant_id").notNull(),
    participantNameSnapshot: varchar("participant_name_snapshot", { length: 100 }).notNull(),
    subtotal: money("subtotal").notNull(),
    percentageRaw: numeric("percentage_raw", { precision: 12, scale: 8 }).notNull(),
    percentageRounded: integer("percentage_rounded").notNull(),
    promoAllocation: money("promo_allocation").notNull(),
    finalAmount: money("final_amount").notNull(),
    calculationVersion: varchar("calculation_version", { length: 20 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "results_transaction_fk", columns: [t.transactionId], foreignColumns: [transactions.id] }).onDelete("restrict"),
    foreignKey({ name: "results_participant_fk", columns: [t.transactionParticipantId], foreignColumns: [transactionParticipants.id] }).onDelete("restrict"),
    uniqueIndex("transaction_calculation_results_uq").on(t.transactionId, t.transactionParticipantId),
  ],
);

/** Audit trail for status changes (finalize / reopen). */
export const transactionEvents = pgTable(
  "transaction_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionId: fk("transaction_id").notNull().references(() => transactions.id, { onDelete: "restrict" }),
    action: varchar("action", { length: 30 }).notNull(),
    note: text("note"),
    payload: text("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: fk("created_by"),
  },
  (t) => [index("transaction_events_transaction_idx").on(t.transactionId)],
);
