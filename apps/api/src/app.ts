import { cors } from "@elysiajs/cors";
import { Elysia, t } from "elysia";
import { ApiError } from "./errors";
import * as A from "./services/applications";
import * as AU from "./services/auth";
import { requireAuth, requireRole, resolveSession, SESSION_COOKIE, SESSION_DAYS } from "./services/auth";
import * as P from "./services/participants";
import * as S from "./services/stores";
import * as TG from "./services/telegram";
import * as T from "./services/transactions";
import { exportTransactionXlsx } from "./services/export";

// Numeric path/query params are validated as digit strings and converted explicitly:
// Elysia's t.Numeric coercion fails on Bun's native router (TypeError on defineProperty).
const IdParam = t.String({ pattern: "^[1-9][0-9]{0,15}$" });
const PosInt = t.String({ pattern: "^[1-9][0-9]{0,5}$" });
const Id = t.Object({ id: IdParam });
const Money = t.Integer({ minimum: 0 });
const DateStr = t.String({ format: "date" });
const Name = (max: number) => t.String({ minLength: 1, maxLength: max });

/** Resolves the session cookie for every route of a module (local scope, no plugin dedupe). */
const withAuth = (prefix: string) =>
  new Elysia({ prefix }).resolve(async ({ cookie }) => ({
    auth: await resolveSession(cookie[SESSION_COOKIE]?.value as string | undefined),
  }));

const RoleT = t.Union([t.Literal("admin"), t.Literal("user"), t.Literal("guest")]);

const COOKIE_SECURE = process.env.COOKIE_SECURE === "true";

const authRoutes = withAuth("/auth")
  .post(
    "/login",
    async ({ body, cookie }) => {
      const { token, expiresAt } = await AU.login(body.username, body.password);
      cookie[SESSION_COOKIE]!.set({ value: token, httpOnly: true, sameSite: "lax", path: "/", expires: expiresAt, secure: COOKIE_SECURE });
      return AU.me((await resolveSession(token))!);
    },
    { body: t.Object({ username: t.String({ minLength: 1, maxLength: 50 }), password: t.String({ minLength: 1, maxLength: 200 }) }) },
  )
  .get("/registration", () => ({ enabled: AU.registrationEnabled() }))
  .post(
    "/register",
    async ({ body, cookie, set }) => {
      const { token, expiresAt } = await AU.register(body.username, body.password);
      cookie[SESSION_COOKIE]!.set({ value: token, httpOnly: true, sameSite: "lax", path: "/", expires: expiresAt, secure: COOKIE_SECURE });
      set.status = 201;
      return AU.me((await resolveSession(token))!);
    },
    { body: t.Object({ username: t.String({ minLength: 1, maxLength: 50 }), password: t.String({ minLength: 1, maxLength: 200 }) }) },
  )
  .post("/logout", async ({ auth, cookie, set }) => {
    if (auth) await AU.logout(auth);
    cookie[SESSION_COOKIE]!.set({ value: "", httpOnly: true, sameSite: "lax", path: "/", maxAge: 0, secure: COOKIE_SECURE });
    set.status = 204;
  })
  .get("/me", ({ auth }) => AU.me(requireAuth(auth)))
  .put("/me/group", ({ auth, body }) => AU.selectGroup(requireAuth(auth), body.groupId), {
    body: t.Object({ groupId: t.Integer({ minimum: 1 }) }),
  })
  .put(
    "/me/password",
    async ({ auth, body, set }) => {
      await AU.changeOwnPassword(requireAuth(auth), body.currentPassword, body.newPassword);
      set.status = 204;
    },
    { body: t.Object({ currentPassword: t.String({ minLength: 1 }), newPassword: t.String({ minLength: 1, maxLength: 200 }) }) },
  );

const groupRoutes = withAuth("/groups")
  .get("/", ({ auth }) => AU.myGroups(requireAuth(auth).userId))
  .post(
    "/",
    async ({ auth, body, set }) => {
      set.status = 201;
      return AU.createGroup(requireAuth(auth), body.name);
    },
    { body: t.Object({ name: Name(100) }) },
  )
  .patch("/current", ({ auth, body }) => AU.renameGroup(requireAuth(auth), body.name), { body: t.Object({ name: Name(100) }) });

/** "User" menu: members of the active group (admin/owner only). */
const memberRoutes = withAuth("/members")
  .get("/", ({ auth }) => AU.listMembers(requireAuth(auth)))
  .get("/candidates", ({ auth, query }) => AU.memberCandidates(requireAuth(auth), query.q), { query: t.Object({ q: t.Optional(t.String()) }) })
  .post(
    "/",
    async ({ auth, body, set }) => {
      set.status = 201;
      return AU.addMember(requireAuth(auth), body);
    },
    { body: t.Object({ username: t.String({ minLength: 1, maxLength: 50 }), password: t.Optional(t.String({ maxLength: 200 })), role: RoleT }) },
  )
  .patch("/:id", ({ auth, params, body }) => AU.updateMemberRole(requireAuth(auth), +params.id, body.role), {
    params: t.Object({ id: t.String({ pattern: "^[1-9][0-9]{0,15}$" }) }),
    body: t.Object({ role: RoleT }),
  })
  .delete(
    "/:id",
    async ({ auth, params, set }) => {
      await AU.removeMember(requireAuth(auth), +params.id);
      set.status = 204;
    },
    { params: t.Object({ id: t.String({ pattern: "^[1-9][0-9]{0,15}$" }) }) },
  )
  .put(
    "/:id/password",
    async ({ auth, params, body, set }) => {
      await AU.resetMemberPassword(requireAuth(auth), +params.id, body.newPassword);
      set.status = 204;
    },
    { params: t.Object({ id: t.String({ pattern: "^[1-9][0-9]{0,15}$" }) }, ), body: t.Object({ newPassword: t.String({ minLength: 1, maxLength: 200 }) }) },
  );

const participantRoutes = withAuth("/participants")
  .get("/", ({ auth, query }) => P.listParticipants(requireRole(auth, "read").groupId, { q: query.q, active: query.active === undefined ? undefined : query.active === "true" }), {
    query: t.Object({ q: t.Optional(t.String()), active: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])) }),
  })
  .post(
    "/",
    async ({ auth, body, set }) => {
      const a = requireRole(auth, "manage");
      set.status = 201;
      return P.createParticipant(a.groupId, body);
    },
    { body: t.Object({ name: Name(100), isActive: t.Optional(t.Boolean()) }) },
  )
  .patch("/:id", ({ auth, params, body }) => P.updateParticipant(requireRole(auth, "manage").groupId, +params.id, body), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(100)), isActive: t.Optional(t.Boolean()) }),
  });

const Bool = t.Optional(t.Union([t.Literal("true"), t.Literal("false")]));
const toBool = (v?: "true" | "false") => (v === undefined ? undefined : v === "true");
const StoreItemBody = t.Object({ itemName: Name(150), unitPrice: Money });

const applicationRoutes = withAuth("/applications")
  .get("/", ({ auth, query }) => (requireAuth(auth), A.listApplications({ q: query.q, active: toBool(query.active) })), {
    query: t.Object({ q: t.Optional(t.String()), active: Bool }),
  })
  .post(
    "/",
    async ({ auth, body, set }) => {
      requireRole(auth, "manage");
      set.status = 201;
      return A.createApplication(body);
    },
    { body: t.Object({ name: Name(100), isActive: t.Optional(t.Boolean()) }) },
  )
  .patch("/:id", ({ auth, params, body }) => (requireRole(auth, "manage"), A.updateApplication(+params.id, body)), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(100)), isActive: t.Optional(t.Boolean()) }),
  });

const ApplicationRef = t.Optional(t.Nullable(t.Integer({ minimum: 1 })));

const storeRoutes = withAuth("/stores")
  .get(
    "/",
    ({ auth, query }) =>
      (requireAuth(auth),
      S.listStores({
        q: query.q,
        active: toBool(query.active),
        // applicationId=none → stores without an app
        applicationId: query.applicationId === undefined ? undefined : query.applicationId === "none" ? null : +query.applicationId,
      })),
    { query: t.Object({ q: t.Optional(t.String()), active: Bool, applicationId: t.Optional(t.Union([IdParam, t.Literal("none")])) }) },
  )
  .post(
    "/",
    async ({ auth, body, set }) => {
      requireRole(auth, "manage");
      set.status = 201;
      return S.createStore(body);
    },
    { body: t.Object({ name: Name(150), applicationId: ApplicationRef, items: t.Optional(t.Array(StoreItemBody)) }) },
  )
  .get("/:id", ({ auth, params }) => (requireAuth(auth), S.getStore(+params.id)), { params: Id })
  .patch("/:id", ({ auth, params, body }) => (requireRole(auth, "manage"), S.updateStore(+params.id, body)), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(150)), applicationId: ApplicationRef, isActive: t.Optional(t.Boolean()) }),
  })
  .get("/:id/items", ({ auth, params, query }) => (requireAuth(auth), S.listStoreItems(+params.id, { active: toBool(query.active) })), {
    params: Id,
    query: t.Object({ active: Bool }),
  })
  .post(
    "/:id/items",
    async ({ auth, params, body, set }) => {
      requireRole(auth, "manage");
      set.status = 201;
      return S.addStoreItem(+params.id, body);
    },
    { params: Id, body: StoreItemBody },
  )
  .patch("/:id/items/:itemId", ({ auth, params, body }) => (requireRole(auth, "manage"), S.updateStoreItem(+params.id, +params.itemId, body)), {
    params: t.Object({ id: IdParam, itemId: IdParam }),
    body: t.Object({
      itemName: t.Optional(Name(150)),
      unitPrice: t.Optional(Money),
      isActive: t.Optional(t.Boolean()),
      sortOrder: t.Optional(t.Integer()),
    }),
  })
  .delete(
    "/:id/items/:itemId",
    async ({ auth, params, set }) => {
      requireRole(auth, "manage");
      await S.deleteStoreItem(+params.id, +params.itemId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, itemId: IdParam }) },
  );

const actor = (a: { userId: number; groupId: number }) => ({ userId: a.userId, groupId: a.groupId });

const transactionRoutes = withAuth("/transactions")
  // every route needs a group; /:id routes only see transactions of the active group
  .onBeforeHandle(async ({ auth, params }) => {
    const a = requireRole(auth, "read");
    const id = (params as Record<string, string> | undefined)?.id;
    if (id) await T.assertTransactionInGroup(+id, a.groupId);
  })
  .get("/", ({ auth, query }) =>
    T.listTransactions(auth!.groupId!, {
      ...query,
      storeId: query.storeId ? +query.storeId : undefined,
      applicationId: query.applicationId ? +query.applicationId : undefined,
      page: query.page ? +query.page : undefined, pageSize: query.pageSize ? +query.pageSize : undefined }), {
    query: t.Object({
      q: t.Optional(t.String()),
      status: t.Optional(t.Union([t.Literal("DRAFT"), t.Literal("FINALIZED"), t.Literal("DELETED")])),
      storeId: t.Optional(IdParam),
      applicationId: t.Optional(IdParam),
      dateFrom: t.Optional(DateStr),
      dateTo: t.Optional(DateStr),
      page: t.Optional(PosInt),
      pageSize: t.Optional(PosInt),
    }),
  })
  .post(
    "/",
    async ({ auth, body, set }) => {
      const a = requireRole(auth, "write");
      set.status = 201;
      return T.createTransaction(body, actor(a));
    },
    {
      body: t.Object({
        storeId: t.Integer({ minimum: 1 }),
        transactionDate: DateStr,
        notes: t.Optional(t.Nullable(t.String())),
        participantIds: t.Optional(t.Array(t.Integer({ minimum: 1 }))),
        storeItemIds: t.Optional(t.Array(t.Integer({ minimum: 1 }))),
      }),
    },
  )
  .get("/:id", ({ params }) => T.getTransactionDetail(+params.id), { params: Id })
  .patch("/:id", ({ auth, params, body }) => (requireRole(auth, "write"), T.updateTransaction(+params.id, body)), {
    params: Id,
    body: t.Object({
      transactionDate: t.Optional(DateStr),
      notes: t.Optional(t.Nullable(t.String())),
    }),
  })
  .delete(
    "/:id",
    async ({ auth, params, set }) => {
      await T.deleteTransaction(+params.id, actor(requireRole(auth, "write")));
      set.status = 204;
    },
    { params: Id },
  )
  .post("/:id/participants", ({ auth, params, body }) => (requireRole(auth, "write"), T.addParticipants(+params.id, body.participantIds)), {
    params: Id,
    body: t.Object({ participantIds: t.Array(t.Integer({ minimum: 1 }), { minItems: 1 }) }),
  })
  .delete(
    "/:id/participants/:participantId",
    async ({ auth, params, set }) => {
      requireRole(auth, "write");
      await T.removeParticipant(+params.id, +params.participantId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, participantId: IdParam }) },
  )
  .post(
    "/:id/items",
    async ({ auth, params, body, set }) => {
      requireRole(auth, "write");
      set.status = 201;
      return T.addItems(+params.id, body);
    },
    {
      params: Id,
      // store transactions: { storeItemIds }; legacy transactions without a store: { itemName, unitPrice }
      body: t.Union([t.Object({ storeItemIds: t.Array(t.Integer({ minimum: 1 }), { minItems: 1 }) }), StoreItemBody]),
    },
  )
  .patch("/:id/items/:itemId", ({ auth, params, body }) => (requireRole(auth, "write"), T.updateItem(+params.id, +params.itemId, body)), {
    params: t.Object({ id: IdParam, itemId: IdParam }),
    body: t.Object({ itemName: t.Optional(Name(150)), unitPrice: t.Optional(Money), sortOrder: t.Optional(t.Integer()) }),
  })
  .delete(
    "/:id/items/:itemId",
    async ({ auth, params, set }) => {
      requireRole(auth, "write");
      await T.deleteItem(+params.id, +params.itemId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, itemId: IdParam }) },
  )
  .put(
    "/:id/items/:itemId/allocations",
    async ({ auth, params, body }) => {
      requireRole(auth, "write");
      await T.saveItemAllocations(+params.id, +params.itemId, body.allocations);
      return T.calculateTransaction(+params.id);
    },
    {
      params: t.Object({ id: IdParam, itemId: IdParam }),
      body: t.Object({
        allocations: t.Array(t.Object({ transactionParticipantId: t.Integer({ minimum: 1 }), quantity: t.Integer({ minimum: 0 }) })),
      }),
    },
  )
  // bulk variant used by the spreadsheet grid
  .put(
    "/:id/allocations",
    async ({ auth, params, body }) => {
      requireRole(auth, "write");
      await T.saveAllocations(+params.id, body.allocations);
      return T.calculateTransaction(+params.id);
    },
    {
      params: Id,
      body: t.Object({
        allocations: t.Array(
          t.Object({
            transactionItemId: t.Integer({ minimum: 1 }),
            transactionParticipantId: t.Integer({ minimum: 1 }),
            quantity: t.Integer({ minimum: 0 }),
          }),
        ),
      }),
    },
  )
  .put(
    "/:id/pricing",
    async ({ auth, params, body }) => {
      requireRole(auth, "write");
      await T.savePricing(+params.id, body);
      return T.calculateTransaction(+params.id);
    },
    { params: Id, body: t.Object({ finalPrice: Money, parkingAmount: Money }) },
  )
  .post("/:id/calculate", ({ params, body }) => T.calculateTransaction(+params.id, body ?? undefined), {
    params: Id,
    body: t.Optional(t.Object({ finalPrice: t.Optional(Money), parkingAmount: t.Optional(Money) })),
  })
  .get("/:id/results", ({ params }) => T.getResults(+params.id), { params: Id })
  .put("/:id/payment-info", ({ auth, params, body }) => (requireRole(auth, "write"), T.savePaymentInfo(+params.id, body)), {
    params: Id,
    body: t.Object({
      paymentTo: t.Optional(t.Nullable(t.String({ maxLength: 150 }))),
      paymentAccount: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
    }),
  })
  .get("/:id/telegram-caption", async ({ params }) => ({ caption: await TG.buildCaption(+params.id) }), { params: Id })
  .post("/:id/telegram", ({ auth, params, body }) => (requireRole(auth, "write"), TG.sendResultToTelegram(+params.id, body.photo)), {
    params: Id,
    body: t.Object({ photo: t.File() }),
  })
  .post("/:id/finalize", ({ auth, params, body }) => T.finalizeTransaction(+params.id, body ?? {}, actor(requireRole(auth, "write"))), {
    params: Id,
    body: t.Optional(t.Object({ acknowledgeIssues: t.Optional(t.Boolean()), note: t.Optional(t.String()) })),
  })
  // reopening a finalized transaction is a privileged action
  .post("/:id/reopen", ({ auth, params, body }) => T.reopenTransaction(+params.id, body.reason, actor(requireRole(auth, "manage"))), {
    params: Id,
    body: t.Object({ reason: t.String({ minLength: 1 }) }),
  })
  .get(
    "/:id/export.xlsx",
    async ({ params }) => {
      const { filename, buffer } = await exportTransactionXlsx(+params.id);
      return new Response(buffer, {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${filename}"`,
        },
      });
    },
    { params: Id },
  );

export function createApp(opts: { corsOrigin?: string } = {}) {
  return new Elysia()
    .use(cors({ origin: opts.corsOrigin ?? true }))
    .error({ ApiError })
    .onError(({ code, error, set }) => {
      if (error instanceof ApiError) {
        set.status = error.status;
        return { error: { code: error.code, message: error.message, details: error.details } };
      }
      if (code === "VALIDATION") {
        set.status = 400;
        return { error: { code: "VALIDATION_ERROR", message: "Input tidak valid", details: error.all } };
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return { error: { code: "NOT_FOUND", message: "Endpoint tidak ditemukan" } };
      }
      if (code === "PARSE") {
        set.status = 400;
        return { error: { code: "PARSE_ERROR", message: "Body JSON tidak valid" } };
      }
      // postgres constraint violations
      const pgCode = (error as { code?: string }).code;
      if (pgCode === "23505" || pgCode === "23503" || pgCode === "23514") {
        set.status = 409;
        return { error: { code: "CONSTRAINT_VIOLATION", message: (error as Error).message } };
      }
      console.error(error);
      set.status = 500;
      return { error: { code: "INTERNAL_ERROR", message: "Terjadi kesalahan pada server" } };
    })
    .get("/health", () => ({ ok: true }))
    .group("/api/v1", (app) =>
      app
        .use(authRoutes)
        .use(groupRoutes)
        .use(memberRoutes)
        .use(
          withAuth("")
            .get("/dashboard", ({ auth }) => T.getDashboard(requireRole(auth, "read").groupId))
            .get("/payment-info/recent", ({ auth }) => T.recentPaymentInfo(requireRole(auth, "read").groupId))
            .get("/telegram/status", ({ auth }) => (requireAuth(auth), TG.telegramStatus())),
        )
        .use(participantRoutes)
        .use(applicationRoutes)
        .use(storeRoutes)
        .use(transactionRoutes),
    );
}
