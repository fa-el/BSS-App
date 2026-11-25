import { and, asc, eq, ilike, isNull, type SQL } from "drizzle-orm";
import { db } from "../db/client";
import { participants } from "../db/schema";
import { conflict, notFound } from "../errors";

export async function listParticipants(opts: { q?: string; active?: boolean }) {
  const where: SQL[] = [isNull(participants.deletedAt)];
  if (opts.q) where.push(ilike(participants.name, `%${opts.q}%`));
  if (opts.active !== undefined) where.push(eq(participants.isActive, opts.active));
  return db
    .select({ id: participants.id, name: participants.name, isActive: participants.isActive, createdAt: participants.createdAt, updatedAt: participants.updatedAt })
    .from(participants)
    .where(and(...where))
    .orderBy(asc(participants.name));
}

async function assertUniqueName(name: string, exceptId?: number) {
  const [existing] = await db
    .select({ id: participants.id })
    .from(participants)
    .where(and(isNull(participants.deletedAt), ilike(participants.name, name)));
  if (existing && existing.id !== exceptId) throw conflict("DUPLICATE_NAME", `Peserta "${name}" sudah ada`);
}

export async function createParticipant(input: { name: string; isActive?: boolean }) {
  const name = input.name.trim();
  await assertUniqueName(name);
  const [row] = await db.insert(participants).values({ name, isActive: input.isActive ?? true }).returning();
  return row!;
}

export async function updateParticipant(id: number, input: { name?: string; isActive?: boolean }) {
  const name = input.name?.trim();
  if (name) await assertUniqueName(name, id);
  const [row] = await db
    .update(participants)
    .set({ ...(name ? { name } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}), updatedAt: new Date() })
    .where(and(eq(participants.id, id), isNull(participants.deletedAt)))
    .returning();
  if (!row) throw notFound("Peserta");
  return row;
}
