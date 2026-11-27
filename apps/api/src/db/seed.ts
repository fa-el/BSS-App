/**
 * Seeds master participants, the store "Tinutuan Marlan" with its catalog, and the
 * reference transaction from worksheet "Marlan". Safe to run repeatedly.
 */
import { MARLAN_FINAL_PRICE, MARLAN_ITEMS, MARLAN_PARKING, MARLAN_PARTICIPANTS } from "@bss/core";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, sqlClient } from "./client";
import { groupMembers, groups, participants, storeItems, stores, transactionItems, transactions } from "./schema";
import * as S from "../services/stores";
import * as T from "../services/transactions";

const STORE_NAME = "Tinutuan Marlan";

// participants and transactions belong to a group: SEED_GROUP (name) or the first group
const [group] = process.env.SEED_GROUP
  ? await db.select().from(groups).where(and(eq(groups.name, process.env.SEED_GROUP), isNull(groups.deletedAt)))
  : await db.select().from(groups).where(isNull(groups.deletedAt)).orderBy(groups.id).limit(1);
if (!group) {
  console.error('Belum ada group. Jalankan dulu: bun run user:create-owner <username> <password> --group "<nama>"');
  process.exit(1);
}
const [owner] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.role, "owner")));
const actor = { groupId: group.id, userId: owner?.userId ?? group.createdBy! };

const inGroup = and(isNull(participants.deletedAt), eq(participants.groupId, group.id), inArray(participants.name, [...MARLAN_PARTICIPANTS]));
const existing = await db.select().from(participants).where(inGroup);
const missing = MARLAN_PARTICIPANTS.filter((n) => !existing.some((p) => p.name === n));
if (missing.length) await db.insert(participants).values(missing.map((name) => ({ name, groupId: group.id })));
const people = await db.select().from(participants).where(inGroup);
const idOf = new Map(people.map((p) => [p.name, p.id]));

let [store] = await db.select().from(stores).where(and(eq(stores.name, STORE_NAME), isNull(stores.deletedAt)));
if (!store) {
  const created = await S.createStore({ name: STORE_NAME, items: MARLAN_ITEMS.map((i) => ({ itemName: i.name, unitPrice: i.unitPrice })) });
  [store] = await db.select().from(stores).where(eq(stores.id, created.id));
  console.log(`Toko "${STORE_NAME}" dibuat dengan ${MARLAN_ITEMS.length} barang`);
}
const catalog = await db.select().from(storeItems).where(and(eq(storeItems.storeId, store!.id), isNull(storeItems.deletedAt)));

const [already] = await db
  .select()
  .from(transactions)
  .where(and(eq(transactions.name, "Marlan"), eq(transactions.groupId, group.id), isNull(transactions.deletedAt)));
const [linked] = await db
  .select()
  .from(transactions)
  .where(and(eq(transactions.storeId, store!.id), eq(transactions.groupId, group.id), isNull(transactions.deletedAt)));

if (already && !already.storeId && already.status === "DRAFT") {
  // created before stores existed: link it to the store and its catalog
  await db.update(transactions).set({ storeId: store!.id, name: STORE_NAME, merchant: STORE_NAME }).where(eq(transactions.id, already.id));
  for (const c of catalog) {
    await db
      .update(transactionItems)
      .set({ storeItemId: c.id })
      .where(and(eq(transactionItems.transactionId, already.id), eq(transactionItems.itemName, c.itemName), isNull(transactionItems.storeItemId)));
  }
  console.log(`Transaksi Marlan (id ${already.id}) ditautkan ke toko "${STORE_NAME}"`);
} else if (already || linked) {
  console.log("Transaksi Marlan sudah ada; lewati.");
} else {
  const trx = await T.createTransaction({
    storeId: store!.id,
    transactionDate: "2026-01-01",
    notes: "Data acuan dari workbook diskon.xlsx, sheet Marlan",
    participantIds: MARLAN_PARTICIPANTS.map((n) => idOf.get(n)!),
  }, actor);
  const detail = await T.getTransactionDetail(trx.id);
  const tpOf = new Map(detail.participants.map((p) => [p.name, p.id]));
  const itemOf = new Map(detail.items.map((i) => [i.itemName, i.id]));
  const allocations: T.AllocationInput[] = MARLAN_ITEMS.flatMap((item) =>
    Object.entries(item.quantities).map(([name, quantity]) => ({
      transactionItemId: itemOf.get(item.name)!,
      transactionParticipantId: tpOf.get(name)!,
      quantity: quantity!,
    })),
  );
  await T.saveAllocations(trx.id, allocations);
  await T.savePricing(trx.id, { finalPrice: MARLAN_FINAL_PRICE, parkingAmount: MARLAN_PARKING });
  const r = await T.calculateTransaction(trx.id);
  console.log(`Transaksi Marlan dibuat (id ${trx.id}): total ${r.totalItemAmount}, promo-parkir ${r.promoParking}, tagihan ${r.totalFinalAmount}`);
}
await sqlClient.end();
