import { calculate, type CalcInput, type CalcResult } from "@bss/core";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, sum, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/client";
import {
  applications,
  participants,
  storeItems,
  stores,
  transactionCalculationResults,
  transactionEvents,
  transactionItemAllocations,
  transactionItems,
  transactionParticipants,
  transactions,
  users,
  type TransactionStatus,
} from "../db/schema";
import { ApiError, conflict, notFound, unprocessable } from "../errors";

type Executor = typeof db | Tx;

/** Who performs a write and in which group (from the session). */
export interface Actor {
  userId: number;
  groupId: number;
}

const creator = alias(users, "creator");
const deleter = alias(users, "deleter");

/* ------------------------------------------------------------------ helpers */

function generateCode(date: string) {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `BSS-${date.replaceAll("-", "")}-${rand}`;
}

async function getHeader(ex: Executor, id: number, forUpdate = false, includeDeleted = false) {
  const query = ex
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), includeDeleted ? undefined : isNull(transactions.deletedAt)));
  const [row] = forUpdate ? await query.for("update") : await query;
  if (!row) throw notFound("Transaksi");
  return row;
}

/**
 * Group isolation for every /transactions/:id route: a transaction of another group is
 * reported as not found. Deleted transactions stay readable (to show who deleted them).
 */
export async function assertTransactionInGroup(id: number, groupId: number) {
  const [row] = await db.select({ groupId: transactions.groupId }).from(transactions).where(eq(transactions.id, id));
  if (!row || row.groupId !== groupId) throw notFound("Transaksi");
}

async function getDraft(ex: Executor, id: number) {
  const row = await getHeader(ex, id, ex !== db);
  if (row.status !== "DRAFT") {
    throw conflict("TRANSACTION_LOCKED", "Transaksi sudah difinalisasi. Buka kembali transaksi untuk mengubah data.");
  }
  return row;
}

async function touch(ex: Executor, id: number) {
  await ex.update(transactions).set({ updatedAt: new Date() }).where(eq(transactions.id, id));
}

async function loadParticipants(ex: Executor, transactionId: number) {
  return ex
    .select({
      id: transactionParticipants.id,
      participantId: transactionParticipants.participantId,
      name: transactionParticipants.participantNameSnapshot,
      currentName: participants.name,
      sortOrder: transactionParticipants.sortOrder,
    })
    .from(transactionParticipants)
    .innerJoin(participants, eq(participants.id, transactionParticipants.participantId))
    .where(eq(transactionParticipants.transactionId, transactionId))
    .orderBy(asc(transactionParticipants.sortOrder), asc(transactionParticipants.id));
}

async function loadItems(ex: Executor, transactionId: number) {
  const items = await ex
    .select({
      id: transactionItems.id,
      storeItemId: transactionItems.storeItemId,
      itemName: transactionItems.itemName,
      unitPrice: transactionItems.unitPrice,
      sortOrder: transactionItems.sortOrder,
    })
    .from(transactionItems)
    .where(and(eq(transactionItems.transactionId, transactionId), isNull(transactionItems.deletedAt)))
    .orderBy(asc(transactionItems.sortOrder), asc(transactionItems.id));
  const allocations = items.length
    ? await ex
        .select({
          transactionItemId: transactionItemAllocations.transactionItemId,
          transactionParticipantId: transactionItemAllocations.transactionParticipantId,
          quantity: transactionItemAllocations.quantity,
        })
        .from(transactionItemAllocations)
        .where(inArray(transactionItemAllocations.transactionItemId, items.map((i) => i.id)))
    : [];
  return items.map((item) => ({
    ...item,
    quantities: Object.fromEntries(
      allocations.filter((a) => a.transactionItemId === item.id && a.quantity > 0).map((a) => [a.transactionParticipantId, a.quantity]),
    ) as Record<number, number>,
  }));
}

async function buildCalcInput(ex: Executor, transactionId: number, pricing: { finalPrice: number; parkingAmount: number }): Promise<CalcInput> {
  const [tps, items] = await Promise.all([loadParticipants(ex, transactionId), loadItems(ex, transactionId)]);
  return {
    participants: tps.map((p) => ({ id: p.id, name: p.name })),
    items: items.map((i) => ({ id: i.id, name: i.itemName, unitPrice: i.unitPrice, quantities: i.quantities })),
    ...pricing,
  };
}

/* --------------------------------------------------------------- header CRUD */

export interface ListFilter {
  q?: string;
  /** DELETED lists soft-deleted transactions only */
  status?: TransactionStatus | "DELETED";
  storeId?: number;
  applicationId?: number;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export async function listTransactions(groupId: number, f: ListFilter) {
  const where: SQL[] = [eq(transactions.groupId, groupId)];
  if (f.status === "DELETED") where.push(sql`${transactions.deletedAt} is not null`);
  else {
    where.push(isNull(transactions.deletedAt));
    if (f.status) where.push(eq(transactions.status, f.status));
  }
  if (f.q) {
    const like = `%${f.q}%`;
    where.push(or(ilike(transactions.name, like), ilike(transactions.transactionCode, like), ilike(transactions.merchant, like))!);
  }
  if (f.storeId) where.push(eq(transactions.storeId, f.storeId));
  if (f.applicationId) where.push(eq(transactions.applicationId, f.applicationId));
  if (f.dateFrom) where.push(gte(transactions.transactionDate, f.dateFrom));
  if (f.dateTo) where.push(lte(transactions.transactionDate, f.dateTo));
  const page = Math.max(1, f.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, f.pageSize ?? 20));

  const participantCount = db
    .select({ transactionId: transactionParticipants.transactionId, n: count().as("n") })
    .from(transactionParticipants)
    .groupBy(transactionParticipants.transactionId)
    .as("pc");

  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: transactions.id,
        transactionCode: transactions.transactionCode,
        name: transactions.name,
        transactionDate: transactions.transactionDate,
        merchant: transactions.merchant,
        storeId: transactions.storeId,
        applicationId: transactions.applicationId,
        applicationName: applications.name,
        status: transactions.status,
        finalPrice: transactions.finalPrice,
        parkingAmount: transactions.parkingAmount,
        totalItemAmount: transactions.totalItemAmount,
        promoParking: transactions.promoParking,
        totalFinalAmount: transactions.totalFinalAmount,
        participantCount: sql<number>`coalesce(${participantCount.n}, 0)::int`,
        createdByName: creator.username,
        deletedAt: transactions.deletedAt,
        deletedByName: deleter.username,
        updatedAt: transactions.updatedAt,
      })
      .from(transactions)
      .leftJoin(participantCount, eq(participantCount.transactionId, transactions.id))
      .leftJoin(applications, eq(applications.id, transactions.applicationId))
      .leftJoin(creator, eq(creator.id, transactions.createdBy))
      .leftJoin(deleter, eq(deleter.id, transactions.deletedBy))
      .where(and(...where))
      .orderBy(desc(transactions.transactionDate), desc(transactions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(transactions).where(and(...where)),
  ]);
  return { data: rows, page, pageSize, total: totalRow?.total ?? 0 };
}

export interface CreateInput {
  storeId: number;
  transactionDate: string;
  notes?: string | null;
  participantIds?: number[];
  /** catalog items to include; defaults to every active item of the store */
  storeItemIds?: number[];
}

/** Transaction name and merchant are taken from the store. */
export async function createTransaction(input: CreateInput, actor: Actor) {
  return db.transaction(async (tx) => {
    const [store] = await tx.select().from(stores).where(and(eq(stores.id, input.storeId), isNull(stores.deletedAt)));
    if (!store) throw unprocessable("STORE_NOT_FOUND", "Toko tidak ditemukan");
    if (!store.isActive) throw unprocessable("STORE_INACTIVE", `Toko "${store.name}" nonaktif`);
    const [row] = await tx
      .insert(transactions)
      .values({
        transactionCode: generateCode(input.transactionDate),
        groupId: actor.groupId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        name: store.name,
        merchant: store.name,
        storeId: store.id,
        applicationId: store.applicationId,
        transactionDate: input.transactionDate,
        notes: input.notes?.trim() || null,
      })
      .returning();
    if (input.participantIds?.length) await insertParticipants(tx, row!.id, input.participantIds);
    const itemIds =
      input.storeItemIds ??
      (await tx
        .select({ id: storeItems.id })
        .from(storeItems)
        .where(and(eq(storeItems.storeId, store.id), eq(storeItems.isActive, true), isNull(storeItems.deletedAt)))
        .orderBy(asc(storeItems.sortOrder), asc(storeItems.id))).map((i) => i.id);
    await insertStoreItems(tx, row!.id, store.id, itemIds);
    return row!;
  });
}

export async function updateTransaction(id: number, input: { transactionDate?: string; notes?: string | null }) {
  return db.transaction(async (tx) => {
    await getDraft(tx, id);
    const [row] = await tx
      .update(transactions)
      .set({
        ...(input.transactionDate !== undefined ? { transactionDate: input.transactionDate } : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, id))
      .returning();
    return row!;
  });
}

export async function deleteTransaction(id: number, actor: Actor) {
  return db.transaction(async (tx) => {
    await getDraft(tx, id);
    await tx.update(transactions).set({ deletedAt: new Date(), deletedBy: actor.userId }).where(eq(transactions.id, id));
  });
}

export async function getTransactionDetail(id: number) {
  const header = await getHeader(db, id, false, true);
  const [tps, items, events, people] = await Promise.all([
    loadParticipants(db, id),
    loadItems(db, id),
    db
      .select({ id: transactionEvents.id, action: transactionEvents.action, note: transactionEvents.note, createdAt: transactionEvents.createdAt, byName: users.username })
      .from(transactionEvents)
      .leftJoin(users, eq(users.id, transactionEvents.createdBy))
      .where(eq(transactionEvents.transactionId, id))
      .orderBy(desc(transactionEvents.createdAt)),
    db
      .select({ createdByName: creator.username, deletedByName: deleter.username })
      .from(transactions)
      .leftJoin(creator, eq(creator.id, transactions.createdBy))
      .leftJoin(deleter, eq(deleter.id, transactions.deletedBy))
      .where(eq(transactions.id, id)),
  ]);
  const [store] = header.storeId
    ? await db.select({ id: stores.id, name: stores.name, isActive: stores.isActive }).from(stores).where(eq(stores.id, header.storeId))
    : [];
  const [application] = header.applicationId
    ? await db.select({ id: applications.id, name: applications.name }).from(applications).where(eq(applications.id, header.applicationId))
    : [];
  return {
    ...header,
    store: store ?? null,
    application: application ?? null,
    createdByName: people[0]?.createdByName ?? null,
    deletedByName: people[0]?.deletedByName ?? null,
    participants: tps,
    items: items.map((i) => ({
      id: i.id,
      storeItemId: i.storeItemId,
      itemName: i.itemName,
      unitPrice: i.unitPrice,
      sortOrder: i.sortOrder,
      quantities: i.quantities,
    })),
    events,
  };
}

/* ------------------------------------------------------------- participants */

async function insertParticipants(tx: Tx, transactionId: number, participantIds: number[]) {
  const ids = [...new Set(participantIds)];
  const [trx] = await tx.select({ groupId: transactions.groupId }).from(transactions).where(eq(transactions.id, transactionId));
  // only participants of the transaction's own group
  const masters = await tx
    .select({ id: participants.id, name: participants.name, isActive: participants.isActive })
    .from(participants)
    .where(and(inArray(participants.id, ids), isNull(participants.deletedAt), eq(participants.groupId, trx!.groupId!)));
  const missing = ids.filter((pid) => !masters.some((m) => m.id === pid));
  if (missing.length) throw unprocessable("PARTICIPANT_NOT_FOUND", "Sebagian peserta tidak ditemukan", { missing });
  const inactive = masters.filter((m) => !m.isActive);
  if (inactive.length) {
    throw unprocessable("PARTICIPANT_INACTIVE", `Peserta nonaktif tidak dapat ditambahkan: ${inactive.map((m) => m.name).join(", ")}`);
  }
  const existing = await tx
    .select({ participantId: transactionParticipants.participantId, sortOrder: transactionParticipants.sortOrder })
    .from(transactionParticipants)
    .where(eq(transactionParticipants.transactionId, transactionId));
  let order = existing.reduce((max, e) => Math.max(max, e.sortOrder), 0);
  const toInsert = ids
    .filter((pid) => !existing.some((e) => e.participantId === pid))
    .map((pid) => ({
      transactionId,
      participantId: pid,
      participantNameSnapshot: masters.find((m) => m.id === pid)!.name,
      sortOrder: ++order,
    }));
  if (toInsert.length) await tx.insert(transactionParticipants).values(toInsert);
}

export async function addParticipants(transactionId: number, participantIds: number[]) {
  await db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    await insertParticipants(tx, transactionId, participantIds);
    await touch(tx, transactionId);
  });
  return loadParticipants(db, transactionId);
}

/** `participantId` is the master participant id. */
export async function removeParticipant(transactionId: number, participantId: number) {
  await db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    const [tp] = await tx
      .select({ id: transactionParticipants.id, name: transactionParticipants.participantNameSnapshot })
      .from(transactionParticipants)
      .where(and(eq(transactionParticipants.transactionId, transactionId), eq(transactionParticipants.participantId, participantId)));
    if (!tp) throw notFound("Peserta transaksi");
    const [used] = await tx
      .select({ total: sum(transactionItemAllocations.quantity).mapWith(Number) })
      .from(transactionItemAllocations)
      .innerJoin(transactionItems, eq(transactionItems.id, transactionItemAllocations.transactionItemId))
      .where(and(eq(transactionItemAllocations.transactionParticipantId, tp.id), isNull(transactionItems.deletedAt)));
    if ((used?.total ?? 0) > 0) {
      throw conflict("PARTICIPANT_IN_USE", `${tp.name} masih memiliki pesanan. Kosongkan kuantitasnya terlebih dahulu.`);
    }
    await tx.delete(transactionItemAllocations).where(eq(transactionItemAllocations.transactionParticipantId, tp.id));
    await tx.delete(transactionParticipants).where(eq(transactionParticipants.id, tp.id));
    await touch(tx, transactionId);
  });
}

/* -------------------------------------------------------------------- items */

/** Copies catalog items (name & price) into the transaction, skipping ones already present. */
async function insertStoreItems(tx: Tx, transactionId: number, storeId: number, storeItemIds: number[]) {
  const ids = [...new Set(storeItemIds)];
  if (!ids.length) return [];
  const catalog = await tx
    .select()
    .from(storeItems)
    .where(and(inArray(storeItems.id, ids), isNull(storeItems.deletedAt)));
  const foreign = ids.filter((id) => !catalog.some((c) => c.id === id && c.storeId === storeId));
  if (foreign.length) throw unprocessable("INVALID_STORE_ITEM", "Sebagian barang bukan bagian dari katalog toko transaksi ini", { storeItemIds: foreign });
  const inactive = catalog.filter((c) => !c.isActive);
  if (inactive.length) throw unprocessable("STORE_ITEM_INACTIVE", `Barang nonaktif: ${inactive.map((c) => c.itemName).join(", ")}`);

  const existing = await tx
    .select({ storeItemId: transactionItems.storeItemId, sortOrder: transactionItems.sortOrder })
    .from(transactionItems)
    .where(and(eq(transactionItems.transactionId, transactionId), isNull(transactionItems.deletedAt)));
  let order = existing.reduce((max, e) => Math.max(max, e.sortOrder), 0);
  const rows = catalog
    .filter((c) => !existing.some((e) => e.storeItemId === c.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((c) => ({ transactionId, storeItemId: c.id, itemName: c.itemName, unitPrice: c.unitPrice, sortOrder: ++order }));
  if (!rows.length) return [];
  return tx.insert(transactionItems).values(rows).returning();
}

export type AddItemInput = { storeItemIds: number[] } | { itemName: string; unitPrice: number };

/**
 * Store-based transactions only accept items from their store's catalog.
 * Free-form items (name + price) remain for older transactions without a store.
 */
export async function addItems(transactionId: number, input: AddItemInput) {
  return db.transaction(async (tx) => {
    const header = await getDraft(tx, transactionId);
    let created;
    if ("storeItemIds" in input) {
      if (!header.storeId) throw unprocessable("NO_STORE", "Transaksi ini tidak terhubung ke toko");
      created = await insertStoreItems(tx, transactionId, header.storeId, input.storeItemIds);
    } else {
      if (header.storeId) throw unprocessable("STORE_CATALOG_ONLY", "Barang harus dipilih dari katalog toko");
      const [m] = await tx
        .select({ max: sql<number>`coalesce(max(${transactionItems.sortOrder}), 0)::int` })
        .from(transactionItems)
        .where(eq(transactionItems.transactionId, transactionId));
      created = await tx
        .insert(transactionItems)
        .values({ transactionId, itemName: input.itemName.trim(), unitPrice: input.unitPrice, sortOrder: (m?.max ?? 0) + 1 })
        .returning();
    }
    await touch(tx, transactionId);
    return created.map((r) => ({ id: r.id, storeItemId: r.storeItemId, itemName: r.itemName, unitPrice: r.unitPrice, sortOrder: r.sortOrder, quantities: {} }));
  });
}

async function getItem(tx: Tx, transactionId: number, itemId: number) {
  const [item] = await tx
    .select()
    .from(transactionItems)
    .where(and(eq(transactionItems.id, itemId), eq(transactionItems.transactionId, transactionId), isNull(transactionItems.deletedAt)));
  if (!item) throw notFound("Item");
  return item;
}

export async function updateItem(transactionId: number, itemId: number, input: { itemName?: string; unitPrice?: number; sortOrder?: number }) {
  return db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    const item = await getItem(tx, transactionId, itemId);
    if (item.storeItemId && (input.itemName !== undefined || input.unitPrice !== undefined)) {
      throw unprocessable("STORE_CATALOG_ITEM", "Nama dan harga barang diubah dari katalog toko");
    }
    const [row] = await tx
      .update(transactionItems)
      .set({
        ...(input.itemName !== undefined ? { itemName: input.itemName.trim() } : {}),
        ...(input.unitPrice !== undefined ? { unitPrice: input.unitPrice } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(transactionItems.id, itemId))
      .returning();
    await touch(tx, transactionId);
    return row!;
  });
}

export async function deleteItem(transactionId: number, itemId: number) {
  await db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    await getItem(tx, transactionId, itemId);
    await tx.update(transactionItems).set({ deletedAt: new Date() }).where(eq(transactionItems.id, itemId));
    await touch(tx, transactionId);
  });
}

export interface AllocationInput {
  transactionItemId: number;
  transactionParticipantId: number;
  quantity: number;
}

async function upsertAllocations(tx: Tx, transactionId: number, allocations: AllocationInput[]) {
  if (!allocations.length) return;
  const [tps, items] = await Promise.all([
    tx.select({ id: transactionParticipants.id }).from(transactionParticipants).where(eq(transactionParticipants.transactionId, transactionId)),
    tx
      .select({ id: transactionItems.id })
      .from(transactionItems)
      .where(and(eq(transactionItems.transactionId, transactionId), isNull(transactionItems.deletedAt))),
  ]);
  const tpIds = new Set(tps.map((p) => p.id));
  const itemIds = new Set(items.map((i) => i.id));
  for (const a of allocations) {
    if (!itemIds.has(a.transactionItemId)) throw unprocessable("INVALID_ITEM", `Item ${a.transactionItemId} bukan bagian dari transaksi ini`);
    if (!tpIds.has(a.transactionParticipantId)) {
      throw unprocessable("INVALID_PARTICIPANT", `Peserta ${a.transactionParticipantId} tidak terdaftar pada transaksi ini`);
    }
  }
  await tx
    .insert(transactionItemAllocations)
    .values(allocations)
    .onConflictDoUpdate({
      target: [transactionItemAllocations.transactionItemId, transactionItemAllocations.transactionParticipantId],
      set: { quantity: sql`excluded.quantity` },
    });
}

export async function saveItemAllocations(transactionId: number, itemId: number, allocations: Omit<AllocationInput, "transactionItemId">[]) {
  await db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    await getItem(tx, transactionId, itemId);
    await upsertAllocations(tx, transactionId, allocations.map((a) => ({ ...a, transactionItemId: itemId })));
    await touch(tx, transactionId);
  });
}

export async function saveAllocations(transactionId: number, allocations: AllocationInput[]) {
  await db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    await upsertAllocations(tx, transactionId, allocations);
    await touch(tx, transactionId);
  });
}

export async function savePricing(transactionId: number, input: { finalPrice: number; parkingAmount: number }) {
  return db.transaction(async (tx) => {
    await getDraft(tx, transactionId);
    const [row] = await tx
      .update(transactions)
      .set({ finalPrice: input.finalPrice, parkingAmount: input.parkingAmount, updatedAt: new Date() })
      .where(eq(transactions.id, transactionId))
      .returning();
    return row!;
  });
}

/* -------------------------------------------------------------- calculation */

export type ResultResponse = CalcResult & { source: "live" | "snapshot"; status: TransactionStatus; finalizedAt: Date | null };

/** Live calculation from stored data. Pricing may be overridden for preview only (not saved). */
export async function calculateTransaction(id: number, override?: { finalPrice?: number; parkingAmount?: number }): Promise<ResultResponse> {
  const header = await getHeader(db, id, false, true);
  const input = await buildCalcInput(db, id, {
    finalPrice: override?.finalPrice ?? header.finalPrice,
    parkingAmount: override?.parkingAmount ?? header.parkingAmount,
  });
  return { ...calculate(input), source: "live", status: header.status, finalizedAt: header.finalizedAt };
}

/** Finalized transactions return the stored snapshot; drafts are calculated live. */
export async function getResults(id: number): Promise<ResultResponse> {
  const header = await getHeader(db, id, false, true);
  if (header.status !== "FINALIZED") return calculateTransaction(id);

  const rows = await db
    .select()
    .from(transactionCalculationResults)
    .innerJoin(transactionParticipants, eq(transactionParticipants.id, transactionCalculationResults.transactionParticipantId))
    .where(eq(transactionCalculationResults.transactionId, id))
    .orderBy(asc(transactionParticipants.sortOrder), asc(transactionParticipants.id));
  const items = await loadItems(db, id);
  const ps = rows.map(({ transaction_calculation_results: r }) => ({
    participantId: r.transactionParticipantId,
    name: r.participantNameSnapshot,
    subtotal: r.subtotal,
    percentage: Number(r.percentageRaw),
    roundedPercentage: r.percentageRounded,
    promoAllocation: r.promoAllocation,
    finalAmount: r.finalAmount,
  }));
  // Recompute derived checks from the snapshot so issues stay visible on finalized data.
  const live = calculate({
    participants: ps.map((p) => ({ id: p.participantId, name: p.name })),
    items: items.map((i) => ({ id: i.id, name: i.itemName, unitPrice: i.unitPrice, quantities: i.quantities })),
    finalPrice: header.finalPrice,
    parkingAmount: header.parkingAmount,
  });
  const totalFinalAmount = ps.reduce((s, p) => s + p.finalAmount, 0);
  const expectedFinalAmount = header.finalPrice + header.parkingAmount;
  return {
    ...live,
    calculationVersion: rows[0]?.transaction_calculation_results.calculationVersion ?? live.calculationVersion,
    totalItemAmount: header.totalItemAmount ?? live.totalItemAmount,
    promoParking: header.promoParking ?? live.promoParking,
    participants: ps,
    totalRoundedPercentage: ps.reduce((s, p) => s + p.roundedPercentage, 0),
    totalPromoAllocation: ps.reduce((s, p) => s + p.promoAllocation, 0),
    totalFinalAmount,
    expectedFinalAmount,
    reconciliationDifference: totalFinalAmount - expectedFinalAmount,
    isReconciled: totalFinalAmount === expectedFinalAmount,
    source: "snapshot",
    status: header.status,
    finalizedAt: header.finalizedAt,
  };
}

export async function finalizeTransaction(id: number, opts: { acknowledgeIssues?: boolean; note?: string }, actor?: Actor) {
  await db.transaction(async (tx) => {
    const header = await getDraft(tx, id);
    const input = await buildCalcInput(tx, id, { finalPrice: header.finalPrice, parkingAmount: header.parkingAmount });
    if (!input.participants.length) throw unprocessable("NO_PARTICIPANTS", "Transaksi belum memiliki peserta");
    const result = calculate(input);
    if (!result.isValid) {
      throw unprocessable("CALCULATION_INVALID", "Kalkulasi belum valid", { issues: result.issues });
    }
    const blocking = result.issues.filter((i) => i.blocking);
    if (blocking.length && !opts.acknowledgeIssues) {
      throw unprocessable(
        "UNRESOLVED_ISSUES",
        "Terdapat masalah yang perlu dikonfirmasi sebelum finalisasi: " + blocking.map((i) => i.message).join(" "),
        { issues: result.issues },
      );
    }

    // refresh name snapshot so the finalized record keeps the names as of finalization
    const tps = await loadParticipants(tx, id);
    for (const tp of tps) {
      if (tp.name !== tp.currentName) {
        await tx.update(transactionParticipants).set({ participantNameSnapshot: tp.currentName }).where(eq(transactionParticipants.id, tp.id));
      }
    }
    const nameOf = new Map(tps.map((tp) => [tp.id, tp.currentName]));

    await tx.delete(transactionCalculationResults).where(eq(transactionCalculationResults.transactionId, id));
    await tx.insert(transactionCalculationResults).values(
      result.participants.map((p) => ({
        transactionId: id,
        transactionParticipantId: p.participantId,
        participantNameSnapshot: nameOf.get(p.participantId) ?? p.name,
        subtotal: p.subtotal,
        percentageRaw: p.percentage.toFixed(8),
        percentageRounded: p.roundedPercentage,
        promoAllocation: p.promoAllocation,
        finalAmount: p.finalAmount,
        calculationVersion: result.calculationVersion,
      })),
    );
    const now = new Date();
    await tx
      .update(transactions)
      .set({
        status: "FINALIZED",
        totalItemAmount: result.totalItemAmount,
        promoParking: result.promoParking,
        totalFinalAmount: result.totalFinalAmount,
        reconciliationDifference: result.reconciliationDifference,
        finalizedAt: now,
        updatedAt: now,
      })
      .where(eq(transactions.id, id));
    await tx.insert(transactionEvents).values({
      transactionId: id,
      action: "FINALIZE",
      createdBy: actor?.userId ?? null,
      note: [opts.note, blocking.length ? `Dikonfirmasi dengan masalah: ${blocking.map((i) => i.code).join(", ")}` : null]
        .filter(Boolean)
        .join(" — ") || null,
      payload: JSON.stringify(result),
    });
  });
  return getResults(id);
}

export async function reopenTransaction(id: number, reason: string, actor?: Actor) {
  if (!reason.trim()) throw unprocessable("REASON_REQUIRED", "Alasan membuka kembali transaksi wajib diisi");
  await db.transaction(async (tx) => {
    const header = await getHeader(tx, id, true);
    if (header.status !== "FINALIZED") throw conflict("NOT_FINALIZED", "Transaksi belum difinalisasi");
    const snapshot = await tx.select().from(transactionCalculationResults).where(eq(transactionCalculationResults.transactionId, id));
    await tx.insert(transactionEvents).values({
      transactionId: id,
      action: "REOPEN",
      createdBy: actor?.userId ?? null,
      note: reason.trim(),
      payload: JSON.stringify({ header, results: snapshot }),
    });
    await tx.delete(transactionCalculationResults).where(eq(transactionCalculationResults.transactionId, id));
    await tx
      .update(transactions)
      .set({
        status: "DRAFT",
        totalItemAmount: null,
        promoParking: null,
        totalFinalAmount: null,
        reconciliationDifference: null,
        finalizedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, id));
  });
  return getTransactionDetail(id);
}

/* ---------------------------------------------------------------- dashboard */

export async function getDashboard(groupId: number) {
  const notDeleted = and(isNull(transactions.deletedAt), eq(transactions.groupId, groupId))!;
  const [[counts], [finalized], recent, [participantCount]] = await Promise.all([
    db
      .select({
        total: count(),
        draft: sql<number>`count(*) filter (where ${transactions.status} = 'DRAFT')::int`,
        finalized: sql<number>`count(*) filter (where ${transactions.status} = 'FINALIZED')::int`,
      })
      .from(transactions)
      .where(notDeleted),
    db
      .select({
        totalItemAmount: sql<number>`coalesce(sum(${transactions.totalItemAmount}), 0)::bigint`.mapWith(Number),
        totalPromo: sql<number>`coalesce(sum(${transactions.promoParking}), 0)::bigint`.mapWith(Number),
        totalPaid: sql<number>`coalesce(sum(${transactions.totalFinalAmount}), 0)::bigint`.mapWith(Number),
      })
      .from(transactions)
      .where(and(notDeleted, eq(transactions.status, "FINALIZED"))),
    db
      .select({
        id: transactions.id,
        transactionCode: transactions.transactionCode,
        name: transactions.name,
        transactionDate: transactions.transactionDate,
        merchant: transactions.merchant,
        applicationName: applications.name,
        status: transactions.status,
        totalFinalAmount: transactions.totalFinalAmount,
      })
      .from(transactions)
      .leftJoin(applications, eq(applications.id, transactions.applicationId))
      .where(notDeleted)
      .orderBy(desc(transactions.updatedAt))
      .limit(5),
    db
      .select({ n: count() })
      .from(participants)
      .where(and(isNull(participants.deletedAt), eq(participants.isActive, true), eq(participants.groupId, groupId))),
  ]);
  return {
    transactionCount: counts?.total ?? 0,
    draftCount: counts?.draft ?? 0,
    finalizedCount: counts?.finalized ?? 0,
    activeParticipantCount: participantCount?.n ?? 0,
    totalItemAmount: finalized?.totalItemAmount ?? 0,
    totalPromo: finalized?.totalPromo ?? 0,
    totalPaid: finalized?.totalPaid ?? 0,
    recent,
  };
}

export { ApiError };

/* ------------------------------------------------------------- payment info */

/**
 * Payment destination does not affect the calculation, so it stays editable after finalization
 * (it is often only known once someone has paid the bill).
 */
export async function savePaymentInfo(id: number, input: { paymentTo?: string | null; paymentAccount?: string | null }) {
  await getHeader(db, id);
  const [row] = await db
    .update(transactions)
    .set({
      ...(input.paymentTo !== undefined ? { paymentTo: input.paymentTo?.trim() || null } : {}),
      ...(input.paymentAccount !== undefined ? { paymentAccount: input.paymentAccount?.trim() || null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(transactions.id, id))
    .returning({ paymentTo: transactions.paymentTo, paymentAccount: transactions.paymentAccount });
  return row!;
}

/** Most recently used payment destinations, for quick re-use. */
export async function recentPaymentInfo(groupId: number, limit = 10) {
  const rows = await db
    .select({
      paymentTo: transactions.paymentTo,
      paymentAccount: transactions.paymentAccount,
      lastUsed: sql<string>`max(${transactions.updatedAt})`,
    })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.groupId, groupId), sql`${transactions.paymentTo} is not null`))
    .groupBy(transactions.paymentTo, transactions.paymentAccount)
    .orderBy(desc(sql`max(${transactions.updatedAt})`))
    .limit(limit);
  return rows.map(({ paymentTo, paymentAccount }) => ({ paymentTo: paymentTo!, paymentAccount }));
}
