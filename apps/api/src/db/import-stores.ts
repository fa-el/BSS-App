/**
 * Imports store catalogs from a CSV with columns: item name, price, store name, [application]
 * (header row required). The optional 4th column names the ordering app (e.g. Grab); unknown
 * applications are created.
 *
 *   bun run db:import-stores <file.csv> [--dry-run]
 *
 * - Prices like "Rp 14,500" / "Rp 36.364" are read as integer Rupiah.
 * - Stores are matched by exact name + application (case-insensitive); missing stores are created.
 * - An item is skipped when the store already has one with the same name (case/space-insensitive)
 *   and the same price, so the import can be re-run safely. Same name with a different price is
 *   kept as a separate item, because the CSV lists such variants deliberately (e.g. promo prices).
 * - Rows named "Jml Org" (headcount helper rows from the spreadsheet) are not items and are skipped.
 */
import { and, eq, ilike, isNull, sql } from "drizzle-orm";
import { db, sqlClient } from "./client";
import { applications, storeItems, stores } from "./schema";

const NON_ITEM_ROWS = new Set(["jml org"]);

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const key = (name: string, price: number) => `${clean(name).toLowerCase()}|${price}`;

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error("Pemakaian: bun run db:import-stores <file.csv> [--dry-run]");
  process.exit(1);
}
const dryRun = flags.includes("--dry-run");

const [, ...records] = parseCsv(await Bun.file(file).text());
const skipped: string[] = [];
const byStore = new Map<string, { storeName: string; appName: string | null; items: { itemName: string; unitPrice: number }[] }>();
for (const [i, r] of records.entries()) {
  const line = i + 2;
  const [rawName = "", rawPrice = "", rawStore = "", rawApp = ""] = r;
  const itemName = clean(rawName);
  const storeName = clean(rawStore);
  const appName = clean(rawApp) || null;
  const digits = rawPrice.replace(/[^\d]/g, "");
  if (!itemName || !storeName || !digits) {
    skipped.push(`baris ${line}: data tidak lengkap (${r.join(" | ")})`);
    continue;
  }
  if (NON_ITEM_ROWS.has(itemName.toLowerCase())) {
    skipped.push(`baris ${line}: "${itemName}" (${storeName}) bukan barang`);
    continue;
  }
  if (itemName.length > 150 || storeName.length > 150) {
    skipped.push(`baris ${line}: nama terlalu panjang`);
    continue;
  }
  const groupKey = `${storeName.toLowerCase()}|${appName?.toLowerCase() ?? ""}`;
  const group = byStore.get(groupKey) ?? { storeName, appName, items: [] };
  group.items.push({ itemName, unitPrice: Number(digits) });
  byStore.set(groupKey, group);
}

const summary: { store: string; status: string; added: number; duplicates: number; variants: string[] }[] = [];

await db.transaction(async (tx) => {
  for (const { storeName, appName, items } of byStore.values()) {
    let applicationId: number | null = null;
    if (appName) {
      let [app] = await tx.select().from(applications).where(and(isNull(applications.deletedAt), ilike(applications.name, appName)));
      if (!app) [app] = await tx.insert(applications).values({ name: appName }).returning();
      applicationId = app!.id;
    }
    let [store] = await tx
      .select()
      .from(stores)
      .where(
        and(
          isNull(stores.deletedAt),
          ilike(stores.name, storeName),
          applicationId === null ? isNull(stores.applicationId) : eq(stores.applicationId, applicationId),
        ),
      );
    const status = store ? "sudah ada" : "baru";
    if (!store) [store] = await tx.insert(stores).values({ name: storeName, applicationId }).returning();

    const existing = await tx
      .select()
      .from(storeItems)
      .where(and(eq(storeItems.storeId, store!.id), isNull(storeItems.deletedAt)));
    const seen = new Set(existing.map((e) => key(e.itemName, e.unitPrice)));
    const [m] = await tx
      .select({ max: sql<number>`coalesce(max(${storeItems.sortOrder}), 0)::int` })
      .from(storeItems)
      .where(eq(storeItems.storeId, store!.id));
    let order = m?.max ?? 0;

    const toInsert: (typeof storeItems.$inferInsert)[] = [];
    let duplicates = 0;
    for (const item of items) {
      const k = key(item.itemName, item.unitPrice);
      if (seen.has(k)) {
        duplicates++;
        continue;
      }
      seen.add(k);
      toInsert.push({ storeId: store!.id, itemName: item.itemName, unitPrice: item.unitPrice, sortOrder: ++order });
    }
    if (toInsert.length) await tx.insert(storeItems).values(toInsert);

    // same name, different prices within this store's resulting catalog
    const all = [...existing.map((e) => ({ itemName: e.itemName, unitPrice: e.unitPrice })), ...toInsert.map((t) => ({ itemName: t.itemName, unitPrice: t.unitPrice! }))];
    const prices = new Map<string, Set<number>>();
    for (const it of all) {
      const n = clean(it.itemName).toLowerCase();
      prices.set(n, (prices.get(n) ?? new Set()).add(it.unitPrice));
    }
    const variants = [...prices].filter(([, p]) => p.size > 1).map(([n, p]) => `${n} (${[...p].map((x) => x.toLocaleString("id-ID")).join(" / ")})`);
    summary.push({ store: appName ? `${storeName} · ${appName}` : storeName, status, added: toInsert.length, duplicates, variants });
  }
  if (dryRun) tx.rollback();
}).catch((e) => {
  if (!(dryRun && String(e).includes("Rollback"))) throw e;
});

console.log(dryRun ? "== DRY RUN (tidak ada yang disimpan) ==" : "== Impor selesai ==");
for (const s of summary) {
  console.log(`${s.store.padEnd(24)} ${s.status.padEnd(9)} +${String(s.added).padStart(2)} barang${s.duplicates ? `, ${s.duplicates} duplikat dilewati` : ""}`);
  for (const v of s.variants) console.log(`    harga berbeda: ${v}`);
}
console.log(`\nToko: ${summary.length} (${summary.filter((s) => s.status === "baru").length} baru) · barang ditambahkan: ${summary.reduce((a, s) => a + s.added, 0)} · duplikat dilewati: ${summary.reduce((a, s) => a + s.duplicates, 0)}`);
for (const s of skipped) console.log(`Dilewati — ${s}`);
await sqlClient.end();
