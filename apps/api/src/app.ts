import { cors } from "@elysiajs/cors";
import { Elysia, t } from "elysia";
import { ApiError } from "./errors";
import * as A from "./services/applications";
import * as P from "./services/participants";
import * as S from "./services/stores";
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

const participantRoutes = new Elysia({ prefix: "/participants" })
  .get("/", ({ query }) => P.listParticipants({ q: query.q, active: query.active === undefined ? undefined : query.active === "true" }), {
    query: t.Object({ q: t.Optional(t.String()), active: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])) }),
  })
  .post(
    "/",
    async ({ body, set }) => {
      set.status = 201;
      return P.createParticipant(body);
    },
    { body: t.Object({ name: Name(100), isActive: t.Optional(t.Boolean()) }) },
  )
  .patch("/:id", ({ params, body }) => P.updateParticipant(+params.id, body), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(100)), isActive: t.Optional(t.Boolean()) }),
  });

const Bool = t.Optional(t.Union([t.Literal("true"), t.Literal("false")]));
const toBool = (v?: "true" | "false") => (v === undefined ? undefined : v === "true");
const StoreItemBody = t.Object({ itemName: Name(150), unitPrice: Money });

const applicationRoutes = new Elysia({ prefix: "/applications" })
  .get("/", ({ query }) => A.listApplications({ q: query.q, active: toBool(query.active) }), {
    query: t.Object({ q: t.Optional(t.String()), active: Bool }),
  })
  .post(
    "/",
    async ({ body, set }) => {
      set.status = 201;
      return A.createApplication(body);
    },
    { body: t.Object({ name: Name(100), isActive: t.Optional(t.Boolean()) }) },
  )
  .patch("/:id", ({ params, body }) => A.updateApplication(+params.id, body), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(100)), isActive: t.Optional(t.Boolean()) }),
  });

const ApplicationRef = t.Optional(t.Nullable(t.Integer({ minimum: 1 })));

const storeRoutes = new Elysia({ prefix: "/stores" })
  .get(
    "/",
    ({ query }) =>
      S.listStores({
        q: query.q,
        active: toBool(query.active),
        // applicationId=none → stores without an app
        applicationId: query.applicationId === undefined ? undefined : query.applicationId === "none" ? null : +query.applicationId,
      }),
    { query: t.Object({ q: t.Optional(t.String()), active: Bool, applicationId: t.Optional(t.Union([IdParam, t.Literal("none")])) }) },
  )
  .post(
    "/",
    async ({ body, set }) => {
      set.status = 201;
      return S.createStore(body);
    },
    { body: t.Object({ name: Name(150), applicationId: ApplicationRef, items: t.Optional(t.Array(StoreItemBody)) }) },
  )
  .get("/:id", ({ params }) => S.getStore(+params.id), { params: Id })
  .patch("/:id", ({ params, body }) => S.updateStore(+params.id, body), {
    params: Id,
    body: t.Object({ name: t.Optional(Name(150)), applicationId: ApplicationRef, isActive: t.Optional(t.Boolean()) }),
  })
  .get("/:id/items", ({ params, query }) => S.listStoreItems(+params.id, { active: toBool(query.active) }), {
    params: Id,
    query: t.Object({ active: Bool }),
  })
  .post(
    "/:id/items",
    async ({ params, body, set }) => {
      set.status = 201;
      return S.addStoreItem(+params.id, body);
    },
    { params: Id, body: StoreItemBody },
  )
  .patch("/:id/items/:itemId", ({ params, body }) => S.updateStoreItem(+params.id, +params.itemId, body), {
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
    async ({ params, set }) => {
      await S.deleteStoreItem(+params.id, +params.itemId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, itemId: IdParam }) },
  );

const transactionRoutes = new Elysia({ prefix: "/transactions" })
  .get("/", ({ query }) =>
    T.listTransactions({
      ...query,
      storeId: query.storeId ? +query.storeId : undefined,
      applicationId: query.applicationId ? +query.applicationId : undefined,
      page: query.page ? +query.page : undefined, pageSize: query.pageSize ? +query.pageSize : undefined }), {
    query: t.Object({
      q: t.Optional(t.String()),
      status: t.Optional(t.Union([t.Literal("DRAFT"), t.Literal("FINALIZED")])),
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
    async ({ body, set }) => {
      set.status = 201;
      return T.createTransaction(body);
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
  .patch("/:id", ({ params, body }) => T.updateTransaction(+params.id, body), {
    params: Id,
    body: t.Object({
      transactionDate: t.Optional(DateStr),
      notes: t.Optional(t.Nullable(t.String())),
    }),
  })
  .delete(
    "/:id",
    async ({ params, set }) => {
      await T.deleteTransaction(+params.id);
      set.status = 204;
    },
    { params: Id },
  )
  .post("/:id/participants", ({ params, body }) => T.addParticipants(+params.id, body.participantIds), {
    params: Id,
    body: t.Object({ participantIds: t.Array(t.Integer({ minimum: 1 }), { minItems: 1 }) }),
  })
  .delete(
    "/:id/participants/:participantId",
    async ({ params, set }) => {
      await T.removeParticipant(+params.id, +params.participantId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, participantId: IdParam }) },
  )
  .post(
    "/:id/items",
    async ({ params, body, set }) => {
      set.status = 201;
      return T.addItems(+params.id, body);
    },
    {
      params: Id,
      // store transactions: { storeItemIds }; legacy transactions without a store: { itemName, unitPrice }
      body: t.Union([t.Object({ storeItemIds: t.Array(t.Integer({ minimum: 1 }), { minItems: 1 }) }), StoreItemBody]),
    },
  )
  .patch("/:id/items/:itemId", ({ params, body }) => T.updateItem(+params.id, +params.itemId, body), {
    params: t.Object({ id: IdParam, itemId: IdParam }),
    body: t.Object({ itemName: t.Optional(Name(150)), unitPrice: t.Optional(Money), sortOrder: t.Optional(t.Integer()) }),
  })
  .delete(
    "/:id/items/:itemId",
    async ({ params, set }) => {
      await T.deleteItem(+params.id, +params.itemId);
      set.status = 204;
    },
    { params: t.Object({ id: IdParam, itemId: IdParam }) },
  )
  .put(
    "/:id/items/:itemId/allocations",
    async ({ params, body }) => {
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
    async ({ params, body }) => {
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
    async ({ params, body }) => {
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
  .post("/:id/finalize", ({ params, body }) => T.finalizeTransaction(+params.id, body ?? {}), {
    params: Id,
    body: t.Optional(t.Object({ acknowledgeIssues: t.Optional(t.Boolean()), note: t.Optional(t.String()) })),
  })
  .post("/:id/reopen", ({ params, body }) => T.reopenTransaction(+params.id, body.reason), {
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
        .get("/dashboard", () => T.getDashboard())
        .use(participantRoutes)
        .use(applicationRoutes)
        .use(storeRoutes)
        .use(transactionRoutes),
    );
}
