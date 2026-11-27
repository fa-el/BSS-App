/**
 * End-to-end API tests against a real PostgreSQL database (bss_test by default).
 * Requires `docker compose up -d db`.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { MARLAN_FINAL_PRICE, MARLAN_ITEMS, MARLAN_PARKING, MARLAN_PARTICIPANTS } from "@bss/core";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://bss:bss@127.0.0.1:5433/bss_test";
const { db, sqlClient } = await import("./db/client");
const { migrate } = await import("drizzle-orm/postgres-js/migrator");
const { sql } = await import("drizzle-orm");
const { createApp } = await import("./app");
const AU = await import("./services/auth");

const app = createApp();

/** Request as the holder of `cookie` (null = anonymous). */
const as = (cookie: string | null) => async (method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await app.handle(
    new Request(`http://test/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
};

async function login(username: string, password: string) {
  const res = await as(null)("POST", "/auth/login", { username, password });
  if (res.status !== 200) throw new Error(`login ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

// most tests run as the owner of group "Main"
let ownerCookie = "";
const call = (method: string, path: string, body?: unknown) => as(ownerCookie)(method, path, body);

beforeAll(async () => {
  await db.execute(sql`drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;`);
  await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname });
  await AU.createUser({ username: "boss", password: "owner", isOwner: true });
  ownerCookie = await login("boss", "owner");
  const g = await call("POST", "/groups", { name: "Main" });
  if (g.status !== 201) throw new Error(JSON.stringify(g.body));
});
afterAll(() => sqlClient.end());

describe("Marlan end-to-end", () => {
  let trxId: number;
  let storeId: number;
  const tpOf = new Map<string, number>();

  test("create participants and transaction", async () => {
    const ids: number[] = [];
    for (const name of MARLAN_PARTICIPANTS) {
      const r = await call("POST", "/participants", { name });
      expect(r.status).toBe(201);
      ids.push(r.body.id);
    }
    const dup = await call("POST", "/participants", { name: "ai" });
    expect(dup.status).toBe(409);

    const store = await call("POST", "/stores", {
      name: "Tinutuan Marlan",
      items: MARLAN_ITEMS.map((i) => ({ itemName: i.name, unitPrice: i.unitPrice })),
    });
    expect(store.status).toBe(201);
    expect(store.body.items).toHaveLength(11);
    storeId = store.body.id;
    expect((await call("POST", "/stores", { name: "tinutuan marlan" })).status).toBe(409);

    // pick all but the last catalog item at creation; the rest is added later
    const catalogIds = store.body.items.map((i: { id: number }) => i.id);
    const r = await call("POST", "/transactions", {
      storeId,
      transactionDate: "2026-01-01",
      participantIds: ids,
      storeItemIds: catalogIds.slice(0, -1),
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "DRAFT", name: "Tinutuan Marlan", merchant: "Tinutuan Marlan", storeId });
    trxId = r.body.id;
    const d = await call("GET", `/transactions/${trxId}`);
    expect(d.body.participants).toHaveLength(14);
    expect(d.body.items).toHaveLength(10);
    expect(d.body.store.name).toBe("Tinutuan Marlan");
    for (const p of d.body.participants) tpOf.set(p.name, p.id);

    const added = await call("POST", `/transactions/${trxId}/items`, { storeItemIds: catalogIds });
    expect(added.status).toBe(201);
    expect(added.body).toHaveLength(1); // duplicates are skipped
  });

  test("store catalog rules", async () => {
    // free-form items are not allowed on store transactions
    expect((await call("POST", `/transactions/${trxId}/items`, { itemName: "Lain", unitPrice: 1000 })).status).toBe(422);
    // items from another store are rejected
    const other = await call("POST", "/stores", { name: "Toko Lain", items: [{ itemName: "Es teh", unitPrice: 5000 }] });
    const foreign = await call("POST", `/transactions/${trxId}/items`, { storeItemIds: [other.body.items[0].id] });
    expect(foreign.body.error.code).toBe("INVALID_STORE_ITEM");
    // catalog items cannot be repriced from within the transaction
    const item = (await call("GET", `/transactions/${trxId}`)).body.items[0];
    expect((await call("PATCH", `/transactions/${trxId}/items/${item.id}`, { unitPrice: 1 })).status).toBe(422);
  });

  test("allocations, pricing", async () => {
    const items = (await call("GET", `/transactions/${trxId}`)).body.items as { id: number; itemName: string }[];
    for (const item of MARLAN_ITEMS) {
      const itemId = items.find((i) => i.itemName === item.name)!.id;
      const alloc = await call("PUT", `/transactions/${trxId}/items/${itemId}/allocations`, {
        allocations: Object.entries(item.quantities).map(([n, q]) => ({ transactionParticipantId: tpOf.get(n), quantity: q })),
      });
      expect(alloc.status).toBe(200);
    }
    const r = await call("PUT", `/transactions/${trxId}/pricing`, { finalPrice: MARLAN_FINAL_PRICE, parkingAmount: MARLAN_PARKING });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ totalItemAmount: 131000, promoParking: 36300, totalFinalAmount: 94700, reconciliationDifference: 0 });
  });

  test("calculate matches the sheet", async () => {
    const r = await call("POST", `/transactions/${trxId}/calculate`, {});
    const amounts = Object.fromEntries(r.body.participants.map((p: { name: string; finalAmount: number }) => [p.name, p.finalAmount]));
    expect(amounts).toMatchObject({ Ai: 20377, Calvien: 17603, Patris: 20514, Bende: 18603, Echa: 17603, Iva: 0, Priska: 0 });
    // preview override is not persisted
    const preview = await call("POST", `/transactions/${trxId}/calculate`, { finalPrice: 100000 });
    expect(preview.body.finalPrice).toBe(100000);
    expect((await call("GET", `/transactions/${trxId}`)).body.finalPrice).toBe(MARLAN_FINAL_PRICE);
  });

  test("validation and membership rules", async () => {
    expect((await call("PUT", `/transactions/${trxId}/pricing`, { finalPrice: -1, parkingAmount: 0 })).status).toBe(400);
    expect((await call("PUT", `/transactions/${trxId}/pricing`, { finalPrice: 1.5, parkingAmount: 0 })).status).toBe(400);
    const items = (await call("GET", `/transactions/${trxId}`)).body.items;
    const foreign = await call("PUT", `/transactions/${trxId}/allocations`, {
      allocations: [{ transactionItemId: items[0].id, transactionParticipantId: 999999, quantity: 1 }],
    });
    expect(foreign.status).toBe(422);
    const ai = (await call("GET", `/transactions/${trxId}`)).body.participants.find((p: { name: string }) => p.name === "Ai");
    expect((await call("DELETE", `/transactions/${trxId}/participants/${ai.participantId}`)).body.error.code).toBe("PARTICIPANT_IN_USE");
  });

  test("finalize locks the transaction and keeps a snapshot", async () => {
    const r = await call("POST", `/transactions/${trxId}/finalize`, {});
    expect(r.status).toBe(200);
    expect(r.body.source).toBe("snapshot");
    expect(r.body.totalFinalAmount).toBe(94700);

    const locked = await call("PUT", `/transactions/${trxId}/pricing`, { finalPrice: 1, parkingAmount: 0 });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("TRANSACTION_LOCKED");

    // renaming the master participant does not change the finalized record
    const ai = (await call("GET", `/transactions/${trxId}`)).body.participants.find((p: { name: string }) => p.name === "Ai");
    await call("PATCH", `/participants/${ai.participantId}`, { name: "Ai Renamed" });
    const results = await call("GET", `/transactions/${trxId}/results`);
    expect(results.body.participants[0]).toMatchObject({ name: "Ai", finalAmount: 20377 });

    const list = await call("GET", `/transactions?status=FINALIZED`);
    expect(list.body.data[0]).toMatchObject({ id: trxId, totalFinalAmount: 94700, participantCount: 14 });
    const dash = await call("GET", "/dashboard");
    expect(dash.body).toMatchObject({ finalizedCount: 1, totalItemAmount: 131000, totalPromo: 36300 });
  });

  test("reopen requires a reason and is audited", async () => {
    expect((await call("POST", `/transactions/${trxId}/reopen`, { reason: "" })).status).toBe(400);
    const r = await call("POST", `/transactions/${trxId}/reopen`, { reason: "koreksi" });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("DRAFT");
    expect(r.body.events.map((e: { action: string }) => e.action)).toEqual(["REOPEN", "FINALIZE"]);
    expect((await call("GET", `/transactions/${trxId}/results`)).body.source).toBe("live");
  });

  test("catalog edits follow drafts but not finalized snapshots", async () => {
    const store = (await call("GET", `/stores/${storeId}`)).body;
    const campur = store.items.find((i: { itemName: string }) => i.itemName === "Tinutuan campur");
    await call("POST", `/transactions/${trxId}/finalize`, {});
    await call("PATCH", `/stores/${storeId}/items/${campur.id}`, { unitPrice: 18000 });
    expect((await call("GET", `/transactions/${trxId}/results`)).body.totalItemAmount).toBe(131000);
    await call("POST", `/transactions/${trxId}/reopen`, { reason: "uji harga" });
    // reopened draft is still the old price until the catalog changes again
    await call("PATCH", `/stores/${storeId}/items/${campur.id}`, { unitPrice: 17500 });
    expect((await call("GET", `/transactions/${trxId}/results`)).body.totalItemAmount).toBe(133000);
    await call("PATCH", `/stores/${storeId}/items/${campur.id}`, { unitPrice: 17000 });
    await call("PATCH", `/stores/${storeId}`, { name: "Marlan Baru" });
    expect((await call("GET", `/transactions/${trxId}`)).body.name).toBe("Marlan Baru");
  });

  test("xlsx export", async () => {
    const res = await app.handle(new Request(`http://test/api/v1/transactions/${trxId}/export.xlsx`, { headers: { cookie: ownerCookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });
});

describe("applications", () => {
  test("same store name on different apps has separate catalogs and prices", async () => {
    const grab = (await call("POST", "/applications", { name: "Grab" })).body;
    const fore = (await call("POST", "/applications", { name: "Fore" })).body;
    expect((await call("POST", "/applications", { name: "grab" })).status).toBe(409);

    const viaGrab = await call("POST", "/stores", { name: "Fore Coffee", applicationId: grab.id, items: [{ itemName: "americano", unitPrice: 30000 }] });
    const viaApp = await call("POST", "/stores", { name: "Fore Coffee", applicationId: fore.id, items: [{ itemName: "americano", unitPrice: 23636 }] });
    expect(viaGrab.status).toBe(201);
    expect(viaApp.status).toBe(201);
    expect(viaGrab.body.applicationName).toBe("Grab");
    expect((await call("POST", "/stores", { name: "fore coffee", applicationId: grab.id })).status).toBe(409);

    const list = (await call("GET", `/stores?applicationId=${grab.id}`)).body;
    expect(list.map((s: { name: string; applicationName: string }) => `${s.name}@${s.applicationName}`)).toEqual(["Fore Coffee@Grab"]);
    expect((await call("GET", "/stores?applicationId=none")).body.every((s: { applicationId: number | null }) => s.applicationId === null)).toBe(true);

    // transaction copies the store's application; filter by app
    const trx = (await call("POST", "/transactions", { storeId: viaGrab.body.id, transactionDate: "2026-03-01" })).body;
    expect(trx.applicationId).toBe(grab.id);
    const detail = (await call("GET", `/transactions/${trx.id}`)).body;
    expect(detail.application.name).toBe("Grab");
    expect(detail.items[0].unitPrice).toBe(30000);
    const filtered = (await call("GET", `/transactions?applicationId=${grab.id}`)).body.data;
    expect(filtered.map((t: { id: number; applicationName: string }) => [t.id, t.applicationName])).toEqual([[trx.id, "Grab"]]);

    // moving the store to another app updates its drafts
    const gojek = (await call("POST", "/applications", { name: "Gojek" })).body;
    await call("PATCH", `/stores/${viaGrab.body.id}`, { applicationId: gojek.id });
    expect((await call("GET", `/transactions/${trx.id}`)).body.application.name).toBe("Gojek");

    // inactive applications cannot be assigned
    await call("PATCH", `/applications/${gojek.id}`, { isActive: false });
    const r = await call("POST", "/stores", { name: "Toko X", applicationId: gojek.id });
    expect(r.body.error.code).toBe("APPLICATION_INACTIVE");
  });
});

describe("payment info & telegram", () => {
  let trxId: number;
  beforeAll(async () => {
    const store = (await call("POST", "/stores", { name: "Toko Bayar", items: [{ itemName: "Nasi", unitPrice: 20000 }] })).body;
    const p = (await call("POST", "/participants", { name: "Payer" })).body;
    trxId = (await call("POST", "/transactions", { storeId: store.id, transactionDate: "2026-04-01", participantIds: [p.id] })).body.id;
    const d = (await call("GET", `/transactions/${trxId}`)).body;
    await call("PUT", `/transactions/${trxId}/allocations`, {
      allocations: [{ transactionItemId: d.items[0].id, transactionParticipantId: d.participants[0].id, quantity: 1 }],
    });
    await call("PUT", `/transactions/${trxId}/pricing`, { finalPrice: 15000, parkingAmount: 0 });
  });

  test("payment info is editable even after finalize and appears in recent list", async () => {
    await call("POST", `/transactions/${trxId}/finalize`, {});
    const r = await call("PUT", `/transactions/${trxId}/payment-info`, { paymentTo: " Farly OVO ", paymentAccount: "081234567890" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ paymentTo: "Farly OVO", paymentAccount: "081234567890" });
    expect((await call("GET", `/transactions/${trxId}`)).body.paymentTo).toBe("Farly OVO");
    expect((await call("GET", "/payment-info/recent")).body[0]).toEqual({ paymentTo: "Farly OVO", paymentAccount: "081234567890" });
  });

  test("telegram: not configured → 503", async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect((await call("GET", "/telegram/status")).body).toEqual({ configured: false });
    const form = new FormData();
    form.set("photo", new File([new Uint8Array([137, 80, 78, 71])], "x.png", { type: "image/png" }));
    const res = await app.handle(new Request(`http://test/api/v1/transactions/${trxId}/telegram`, { method: "POST", body: form, headers: { cookie: ownerCookie } }));
    expect(res.status).toBe(503);
  });

  test("telegram: sends photo with payment caption", async () => {
    let received: { path: string; chatId: string | null; caption: string | null; photoType: string | null } | null = null;
    const fake = Bun.serve({
      port: 0,
      async fetch(req) {
        const form = await req.formData();
        const photo = form.get("photo") as File | null;
        received = { path: new URL(req.url).pathname, chatId: form.get("chat_id") as string, caption: form.get("caption") as string, photoType: photo?.type ?? null };
        return Response.json({ ok: true, result: {} });
      },
    });
    process.env.TELEGRAM_BOT_TOKEN = "123:abc";
    process.env.TELEGRAM_CHAT_ID = "-1001";
    process.env.TELEGRAM_API_URL = `http://localhost:${fake.port}`;
    try {
      const form = new FormData();
      form.set("photo", new File([new Uint8Array([137, 80, 78, 71])], "ringkasan.png", { type: "image/png" }));
      const res = await app.handle(new Request(`http://test/api/v1/transactions/${trxId}/telegram`, { method: "POST", body: form, headers: { cookie: ownerCookie } }));
      expect(res.status).toBe(200);
      expect(received!.path).toBe("/bot123:abc/sendPhoto");
      expect(received!.chatId).toBe("-1001");
      expect(received!.photoType).toBe("image/png");
      expect(received!.caption).toContain("Toko Bayar");
      expect(received!.caption).toContain("Farly OVO\n081234567890");
      expect(received!.caption).toContain("Payer: Rp15.000");

      // Telegram errors are surfaced
      fake.reload({ fetch: () => Response.json({ ok: false, description: "Bad Request: chat not found" }, { status: 400 }) });
      const bad = await app.handle(new Request(`http://test/api/v1/transactions/${trxId}/telegram`, { method: "POST", body: form, headers: { cookie: ownerCookie } }));
      expect(bad.status).toBe(502);
      expect(((await bad.json()) as { error: { message: string } }).error.message).toContain("chat not found");
    } finally {
      fake.stop();
      delete process.env.TELEGRAM_BOT_TOKEN;
      delete process.env.TELEGRAM_CHAT_ID;
      delete process.env.TELEGRAM_API_URL;
    }
  });
});

describe("real HTTP server", () => {
  // app.handle() skips Bun's native router; numeric path params once broke only there.
  test("path params work through Bun.serve", async () => {
    const server = createApp().listen(0);
    try {
      const base = `http://localhost:${server.server!.port}/api/v1`;
      const opts = { headers: { cookie: ownerCookie } };
      const list = await (await fetch(`${base}/transactions?page=1&pageSize=5`, opts)).json();
      expect(list.data.length).toBeGreaterThan(0);
      expect((await fetch(`${base}/transactions/${list.data[0].id}`, opts)).status).toBe(200);
      expect((await fetch(`${base}/transactions/${list.data[0].id}/results`, opts)).status).toBe(200);
      expect((await fetch(`${base}/transactions/abc`, opts)).status).toBe(400);
      expect((await fetch(`${base}/transactions`)).status).toBe(401);
    } finally {
      server.stop();
    }
  });
});

describe("finalization guards", () => {
  let storeId: number;
  beforeAll(async () => {
    storeId = (await call("POST", "/stores", { name: "Toko Uji", items: [{ itemName: "x", unitPrice: 10000 }] })).body.id;
  });

  test("rounding mismatch blocks finalize until acknowledged", async () => {
    const ids = [];
    for (const name of ["X1", "X2", "X3"]) ids.push((await call("POST", "/participants", { name })).body.id);
    const trx = (await call("POST", "/transactions", { storeId, transactionDate: "2026-02-01", participantIds: ids })).body;
    const { participants: tps, items: [item] } = (await call("GET", `/transactions/${trx.id}`)).body;
    await call("PUT", `/transactions/${trx.id}/items/${item.id}/allocations`, {
      allocations: tps.map((p: { id: number }) => ({ transactionParticipantId: p.id, quantity: 1 })),
    });
    const calc = (await call("PUT", `/transactions/${trx.id}/pricing`, { finalPrice: 20000, parkingAmount: 1000 })).body;
    expect(calc.reconciliationDifference).toBe(90);

    const blocked = await call("POST", `/transactions/${trx.id}/finalize`, {});
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe("UNRESOLVED_ISSUES");

    const ok = await call("POST", `/transactions/${trx.id}/finalize`, { acknowledgeIssues: true });
    expect(ok.status).toBe(200);
    expect(ok.body.reconciliationDifference).toBe(90);
  });

  test("empty transaction cannot be finalized", async () => {
    const p = (await call("POST", "/participants", { name: "Solo" })).body;
    const trx = (await call("POST", "/transactions", { storeId, transactionDate: "2026-02-02", participantIds: [p.id] })).body;
    const r = await call("POST", `/transactions/${trx.id}/finalize`, { acknowledgeIssues: true });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("CALCULATION_INVALID");
  });

  test("inactive participants cannot be added", async () => {
    const p = (await call("POST", "/participants", { name: "Pasif", isActive: false })).body;
    const r = await call("POST", "/transactions", { storeId, transactionDate: "2026-02-03", participantIds: [p.id] });
    expect(r.status).toBe(422);
  });

  test("inactive store cannot be used", async () => {
    const s = (await call("POST", "/stores", { name: "Tutup" })).body;
    await call("PATCH", `/stores/${s.id}`, { isActive: false });
    const r = await call("POST", "/transactions", { storeId: s.id, transactionDate: "2026-02-04" });
    expect(r.body.error.code).toBe("STORE_INACTIVE");
  });
});

describe("auth, roles & groups", () => {
  let storeId: number;
  let participantId: number;
  const cookies: Record<string, string> = {};

  beforeAll(async () => {
    storeId = (await call("POST", "/stores", { name: "Toko Auth", items: [{ itemName: "Kopi", unitPrice: 10000 }] })).body.id;
    participantId = (await call("POST", "/participants", { name: "Anggota Auth" })).body.id;
    for (const role of ["admin", "user", "guest"] as const) {
      const r = await call("POST", "/members", { username: `${role}1`, password: "pass1234", role });
      expect(r.status).toBe(201);
      expect(r.body.created).toBe(true);
      cookies[role] = await login(`${role}1`, "pass1234");
    }
  });

  test("login, me, logout", async () => {
    expect((await as(null)("POST", "/auth/login", { username: "boss", password: "wrong" })).status).toBe(401);
    expect((await as(null)("POST", "/auth/login", { username: "nobody", password: "x" })).status).toBe(401);
    expect((await as(null)("GET", "/transactions")).status).toBe(401);
    const me = (await as(cookies.user!)("GET", "/auth/me")).body;
    // single group → selected automatically at login
    expect(me).toMatchObject({ user: { username: "user1", isOwner: false }, activeGroup: { name: "Main", role: "user" } });

    const temp = await login("guest1", "pass1234");
    expect((await as(temp)("POST", "/auth/logout")).status).toBe(204);
    expect((await as(temp)("GET", "/auth/me")).status).toBe(401);
  });

  test("only owner accounts create groups", async () => {
    expect((await as(cookies.admin!)("POST", "/groups", { name: "X" })).status).toBe(403);
  });

  test("guest: read only", async () => {
    const g = as(cookies.guest!);
    expect((await g("GET", "/transactions")).status).toBe(200);
    expect((await g("GET", "/dashboard")).status).toBe(200);
    expect((await g("POST", "/transactions", { storeId, transactionDate: "2026-05-01" })).status).toBe(403);
    expect((await g("POST", "/participants", { name: "Z" })).status).toBe(403);
    expect((await g("GET", "/members")).status).toBe(403);
  });

  test("user: transactions only, records creator and deleter", async () => {
    const u = as(cookies.user!);
    expect((await u("POST", "/participants", { name: "Z" })).status).toBe(403);
    expect((await u("POST", "/stores", { name: "Z" })).status).toBe(403);
    expect((await u("GET", "/members")).status).toBe(403);

    const trx = await u("POST", "/transactions", { storeId, transactionDate: "2026-05-01", participantIds: [participantId] });
    expect(trx.status).toBe(201);
    expect((await u("GET", `/transactions/${trx.body.id}`)).body.createdByName).toBe("user1");
    expect((await u("DELETE", `/transactions/${trx.body.id}`)).status).toBe(204);

    // deleted transactions stay viewable with who deleted them
    const detail = (await u("GET", `/transactions/${trx.body.id}`)).body;
    expect(detail.deletedByName).toBe("user1");
    expect(detail.deletedAt).not.toBeNull();
    const deleted = (await u("GET", "/transactions?status=DELETED")).body.data;
    expect(deleted.map((t: { id: number }) => t.id)).toContain(trx.body.id);
    expect((await u("GET", "/transactions")).body.data.map((t: { id: number }) => t.id)).not.toContain(trx.body.id);
    expect((await u("PUT", `/transactions/${trx.body.id}/pricing`, { finalPrice: 1, parkingAmount: 0 })).status).toBe(404);
  });

  test("user cannot reopen; admin can", async () => {
    const trx = (await call("POST", "/transactions", { storeId, transactionDate: "2026-05-02", participantIds: [participantId] })).body;
    const d = (await call("GET", `/transactions/${trx.id}`)).body;
    await call("PUT", `/transactions/${trx.id}/allocations`, {
      allocations: [{ transactionItemId: d.items[0].id, transactionParticipantId: d.participants[0].id, quantity: 1 }],
    });
    await call("PUT", `/transactions/${trx.id}/pricing`, { finalPrice: 9000, parkingAmount: 0 });
    expect((await as(cookies.user!)("POST", `/transactions/${trx.id}/finalize`, {})).status).toBe(200);
    expect((await as(cookies.user!)("POST", `/transactions/${trx.id}/reopen`, { reason: "x" })).status).toBe(403);
    const r = await as(cookies.admin!)("POST", `/transactions/${trx.id}/reopen`, { reason: "koreksi" });
    expect(r.status).toBe(200);
    expect(r.body.events.map((e: { action: string; byName: string }) => `${e.action}:${e.byName}`)).toEqual(["REOPEN:admin1", "FINALIZE:user1"]);
  });

  test("members: admin manages admin/user/guest but not owner or self", async () => {
    const a = as(cookies.admin!);
    const list = (await a("GET", "/members")).body as { userId: number; username: string; role: string }[];
    const id = (name: string) => list.find((m) => m.username === name)!.userId;
    expect((await a("PATCH", `/members/${id("guest1")}`, { role: "user" })).status).toBe(200);
    expect((await a("PATCH", `/members/${id("boss")}`, { role: "guest" })).status).toBe(403);
    expect((await a("PATCH", `/members/${id("admin1")}`, { role: "guest" })).status).toBe(403);
    expect((await a("PATCH", `/members/${id("guest1")}`, { role: "owner" })).status).toBe(400);
    expect((await a("PUT", `/members/${id("guest1")}/password`, { newPassword: "baru1234" })).status).toBe(204);
    expect(await login("guest1", "baru1234")).toContain("bss_session=");
    expect((await a("POST", "/members", { username: "guest1", role: "guest" })).status).toBe(409);
    expect((await a("POST", "/members", { username: "nopass", role: "guest" })).status).toBe(422);
  });

  test("group isolation", async () => {
    const mainTrx = (await call("POST", "/transactions", { storeId, transactionDate: "2026-05-03" })).body;
    // the owner creates a second group and switches to it
    const second = await call("POST", "/groups", { name: "Second" });
    expect(second.body.activeGroup.name).toBe("Second");
    expect((await call("GET", `/transactions/${mainTrx.id}`)).status).toBe(404);
    expect((await call("GET", "/transactions")).body.total).toBe(0);
    expect((await call("GET", "/participants")).body).toEqual([]);
    // participants of another group cannot be used
    const t2 = (await call("POST", "/transactions", { storeId, transactionDate: "2026-05-03" })).body;
    expect((await call("POST", `/transactions/${t2.id}/participants`, { participantIds: [participantId] })).status).toBe(422);
    // admin1 is not a member of Second
    expect((await as(cookies.admin!)("PUT", "/auth/me/group", { groupId: second.body.activeGroup.id })).status).toBe(403);
    // back to Main
    const main = second.body.groups.find((g: { name: string }) => g.name === "Main");
    await call("PUT", "/auth/me/group", { groupId: main.id });
    expect((await call("GET", `/transactions/${mainTrx.id}`)).status).toBe(200);
  });

  test("self-registration creates an owner who starts without a group", async () => {
    expect((await as(null)("GET", "/auth/registration")).body).toEqual({ enabled: true });
    const r = await as(null)("POST", "/auth/register", { username: "pendaftar", password: "daftar123" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ user: { username: "pendaftar", isOwner: true }, groups: [], activeGroup: null });
    const cookie = r.headers.get("set-cookie")!.split(";")[0]!;
    expect((await as(cookie)("GET", "/transactions")).body.error.code).toBe("NO_GROUP");
    const g = await as(cookie)("POST", "/groups", { name: "Group Pendaftar" });
    expect(g.body.activeGroup).toMatchObject({ name: "Group Pendaftar", role: "owner" });
    expect((await as(null)("POST", "/auth/register", { username: "PENDAFTAR", password: "x1234" })).status).toBe(409);

    process.env.ALLOW_REGISTRATION = "false";
    expect((await as(null)("POST", "/auth/register", { username: "tutup", password: "x1234" })).status).toBe(403);
    delete process.env.ALLOW_REGISTRATION;
  });

  test("member candidates: existing accounts not yet in the group", async () => {
    const list = (await call("GET", "/members/candidates")).body.map((u: { username: string }) => u.username);
    expect(list).toContain("pendaftar");
    expect(list).not.toContain("boss");
    expect(list).not.toContain("user1");
    expect((await call("GET", "/members/candidates?q=pend")).body.map((u: { username: string }) => u.username)).toEqual(["pendaftar"]);
    expect((await as(cookies.user!)("GET", "/members/candidates")).status).toBe(403);
    // adding an existing account needs no password
    const added = await call("POST", "/members", { username: "pendaftar", role: "guest" });
    expect(added.body).toMatchObject({ username: "pendaftar", role: "guest", created: false });
    expect((await call("GET", "/members/candidates")).body.map((u: { username: string }) => u.username)).not.toContain("pendaftar");
  });

  test("change own password", async () => {
    const u = as(cookies.user!);
    expect((await u("PUT", "/auth/me/password", { currentPassword: "salah", newPassword: "abcd1234" })).status).toBe(422);
    expect((await u("PUT", "/auth/me/password", { currentPassword: "pass1234", newPassword: "abcd1234" })).status).toBe(204);
    expect(await login("user1", "abcd1234")).toContain("bss_session=");
  });
});
