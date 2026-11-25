import { and, asc, count, eq, ilike, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { assertAssignableApplication } from "./applications";
import { db } from "../db/client";
import { applications, storeItems, stores, transactionItems, transactions } from "../db/schema";
import { conflict, notFound } from "../errors";

const itemColumns = {
  id: storeItems.id,
  storeId: storeItems.storeId,
  itemName: storeItems.itemName,
  unitPrice: storeItems.unitPrice,
  isActive: storeItems.isActive,
  sortOrder: storeItems.sortOrder,
};

export async function listStores(opts: { q?: string; active?: boolean; applicationId?: number | null }) {
  const where: SQL[] = [isNull(stores.deletedAt)];
  if (opts.applicationId === null) where.push(isNull(stores.applicationId));
  else if (opts.applicationId !== undefined) where.push(eq(stores.applicationId, opts.applicationId));
  if (opts.q) where.push(ilike(stores.name, `%${opts.q}%`));
  if (opts.active !== undefined) where.push(eq(stores.isActive, opts.active));
  const itemCount = db
    .select({ storeId: storeItems.storeId, n: count().as("n") })
    .from(storeItems)
    .where(and(isNull(storeItems.deletedAt), eq(storeItems.isActive, true)))
    .groupBy(storeItems.storeId)
    .as("ic");
  return db
    .select({
      id: stores.id,
      name: stores.name,
      applicationId: stores.applicationId,
      applicationName: applications.name,
      isActive: stores.isActive,
      itemCount: sql<number>`coalesce(${itemCount.n}, 0)::int`,
      updatedAt: stores.updatedAt,
    })
    .from(stores)
    .leftJoin(itemCount, eq(itemCount.storeId, stores.id))
    .leftJoin(applications, eq(applications.id, stores.applicationId))
    .where(and(...where))
    .orderBy(asc(stores.name), asc(applications.name));
}

async function getStoreRow(id: number) {
  const [row] = await db.select().from(stores).where(and(eq(stores.id, id), isNull(stores.deletedAt)));
  if (!row) throw notFound("Toko");
  return row;
}

export async function listStoreItems(storeId: number, opts: { active?: boolean } = {}) {
  const where: SQL[] = [eq(storeItems.storeId, storeId), isNull(storeItems.deletedAt)];
  if (opts.active !== undefined) where.push(eq(storeItems.isActive, opts.active));
  return db.select(itemColumns).from(storeItems).where(and(...where)).orderBy(asc(storeItems.sortOrder), asc(storeItems.id));
}

export async function getStore(id: number) {
  const store = await getStoreRow(id);
  const [app] = store.applicationId
    ? await db.select({ id: applications.id, name: applications.name }).from(applications).where(eq(applications.id, store.applicationId))
    : [];
  return {
    id: store.id,
    name: store.name,
    applicationId: store.applicationId,
    applicationName: app?.name ?? null,
    isActive: store.isActive,
    items: await listStoreItems(id),
  };
}

/** A store name only needs to be unique per application. */
async function assertUniqueName(name: string, applicationId: number | null, exceptId?: number) {
  const [existing] = await db
    .select({ id: stores.id })
    .from(stores)
    .where(
      and(
        isNull(stores.deletedAt),
        ilike(stores.name, name),
        applicationId === null ? isNull(stores.applicationId) : eq(stores.applicationId, applicationId),
      ),
    );
  if (existing && existing.id !== exceptId) throw conflict("DUPLICATE_NAME", `Toko "${name}" sudah ada untuk aplikasi ini`);
}

export async function createStore(input: { name: string; applicationId?: number | null; items?: { itemName: string; unitPrice: number }[] }) {
  const name = input.name.trim();
  const applicationId = input.applicationId ?? null;
  await assertAssignableApplication(applicationId);
  await assertUniqueName(name, applicationId);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx.insert(stores).values({ name, applicationId }).returning();
    if (input.items?.length) {
      await tx.insert(storeItems).values(input.items.map((i, idx) => ({ storeId: row!.id, itemName: i.itemName.trim(), unitPrice: i.unitPrice, sortOrder: idx + 1 })));
    }
    return row!.id;
  });
  return getStore(id);
}

/** Name and application changes also apply to the store's draft transactions; finalized ones keep theirs. */
export async function updateStore(id: number, input: { name?: string; applicationId?: number | null; isActive?: boolean }) {
  const current = await getStoreRow(id);
  const name = input.name?.trim();
  const appChanged = input.applicationId !== undefined && input.applicationId !== current.applicationId;
  if (appChanged) await assertAssignableApplication(input.applicationId);
  if (name || appChanged) {
    await assertUniqueName(name ?? current.name, appChanged ? (input.applicationId ?? null) : current.applicationId, id);
  }
  await db.transaction(async (tx) => {
    await tx
      .update(stores)
      .set({
        ...(name ? { name } : {}),
        ...(appChanged ? { applicationId: input.applicationId ?? null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(stores.id, id));
    if (name || appChanged) {
      await tx
        .update(transactions)
        .set({
          ...(name ? { name, merchant: name } : {}),
          ...(appChanged ? { applicationId: input.applicationId ?? null } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(transactions.storeId, id), eq(transactions.status, "DRAFT"), isNull(transactions.deletedAt)));
    }
  });
  return getStore(id);
}

export async function addStoreItem(storeId: number, input: { itemName: string; unitPrice: number }) {
  await getStoreRow(storeId);
  const [m] = await db
    .select({ max: sql<number>`coalesce(max(${storeItems.sortOrder}), 0)::int` })
    .from(storeItems)
    .where(eq(storeItems.storeId, storeId));
  const [row] = await db
    .insert(storeItems)
    .values({ storeId, itemName: input.itemName.trim(), unitPrice: input.unitPrice, sortOrder: (m?.max ?? 0) + 1 })
    .returning(itemColumns);
  return row!;
}

async function getStoreItemRow(storeId: number, itemId: number) {
  const [row] = await db
    .select()
    .from(storeItems)
    .where(and(eq(storeItems.id, itemId), eq(storeItems.storeId, storeId), isNull(storeItems.deletedAt)));
  if (!row) throw notFound("Barang");
  return row;
}

/** Draft transactions follow the catalog (name/price); finalized ones keep their snapshot. */
async function syncDraftTransactionItems(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], itemId: number, set: { itemName?: string; unitPrice?: number }) {
  if (set.itemName === undefined && set.unitPrice === undefined) return;
  const drafts = tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.status, "DRAFT"), isNull(transactions.deletedAt)));
  await tx
    .update(transactionItems)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(transactionItems.storeItemId, itemId), isNull(transactionItems.deletedAt), inArray(transactionItems.transactionId, drafts)));
}

export async function updateStoreItem(storeId: number, itemId: number, input: { itemName?: string; unitPrice?: number; isActive?: boolean; sortOrder?: number }) {
  await getStoreItemRow(storeId, itemId);
  const itemName = input.itemName?.trim();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(storeItems)
      .set({
        ...(itemName ? { itemName } : {}),
        ...(input.unitPrice !== undefined ? { unitPrice: input.unitPrice } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(storeItems.id, itemId))
      .returning(itemColumns);
    await syncDraftTransactionItems(tx, itemId, { itemName, unitPrice: input.unitPrice });
    return row!;
  });
}

export async function deleteStoreItem(storeId: number, itemId: number) {
  await getStoreItemRow(storeId, itemId);
  await db.update(storeItems).set({ deletedAt: new Date(), isActive: false }).where(eq(storeItems.id, itemId));
}
