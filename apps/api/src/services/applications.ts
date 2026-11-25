import { and, asc, count, eq, ilike, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "../db/client";
import { applications, stores } from "../db/schema";
import { conflict, notFound, unprocessable } from "../errors";

export async function listApplications(opts: { q?: string; active?: boolean }) {
  const where: SQL[] = [isNull(applications.deletedAt)];
  if (opts.q) where.push(ilike(applications.name, `%${opts.q}%`));
  if (opts.active !== undefined) where.push(eq(applications.isActive, opts.active));
  const storeCount = db
    .select({ applicationId: stores.applicationId, n: count().as("n") })
    .from(stores)
    .where(isNull(stores.deletedAt))
    .groupBy(stores.applicationId)
    .as("sc");
  return db
    .select({
      id: applications.id,
      name: applications.name,
      isActive: applications.isActive,
      storeCount: sql<number>`coalesce(${storeCount.n}, 0)::int`,
    })
    .from(applications)
    .leftJoin(storeCount, eq(storeCount.applicationId, applications.id))
    .where(and(...where))
    .orderBy(asc(applications.name));
}

async function assertUniqueName(name: string, exceptId?: number) {
  const [existing] = await db
    .select({ id: applications.id })
    .from(applications)
    .where(and(isNull(applications.deletedAt), ilike(applications.name, name)));
  if (existing && existing.id !== exceptId) throw conflict("DUPLICATE_NAME", `Aplikasi "${name}" sudah ada`);
}

export async function createApplication(input: { name: string; isActive?: boolean }) {
  const name = input.name.trim();
  await assertUniqueName(name);
  const [row] = await db.insert(applications).values({ name, isActive: input.isActive ?? true }).returning();
  return row!;
}

export async function updateApplication(id: number, input: { name?: string; isActive?: boolean }) {
  const name = input.name?.trim();
  if (name) await assertUniqueName(name, id);
  const [row] = await db
    .update(applications)
    .set({ ...(name ? { name } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}), updatedAt: new Date() })
    .where(and(eq(applications.id, id), isNull(applications.deletedAt)))
    .returning();
  if (!row) throw notFound("Aplikasi");
  return row;
}

/** Validates an application id for assignment to a store (null = no app / bought directly). */
export async function assertAssignableApplication(id: number | null | undefined) {
  if (id === null || id === undefined) return;
  const [row] = await db.select().from(applications).where(and(eq(applications.id, id), isNull(applications.deletedAt)));
  if (!row) throw unprocessable("APPLICATION_NOT_FOUND", "Aplikasi tidak ditemukan");
  if (!row.isActive) throw unprocessable("APPLICATION_INACTIVE", `Aplikasi "${row.name}" nonaktif`);
}
